import { useContext, useEffect, useRef, useState } from "react";
import "./MyOrders.css";
import { StoreContext } from "../../context/StoreContext";
import axios from "axios";
import { formatPrice } from "../../utils/money";
import { assets } from "../../assets/assets";
import { useNavigate } from "react-router-dom";
import RefundModal from "../../components/RefundModal/RefundModal";
import SupportTickets from "../../components/SupportTickets/SupportTickets";
import { claimableParts } from "../../utils/refunds";

const MyOrders = () => {
  const { url, token, restaurants } = useContext(StoreContext);
  const [data, setData] = useState([]);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const latestRef = useRef(null);
  const [supportModal, setSupportModal] = useState({ open: false, order: null, subject: "", message: "" });
  const [reviewModal, setReviewModal] = useState({ open: false, order: null, ratingFood: 5, ratingDriver: 5, comment: "" });
  const [refunds, setRefunds] = useState([]);
  const [storeCredit, setStoreCredit] = useState(0);
  const [refundOrder, setRefundOrder] = useState(null);
  const [ticketsVersion, setTicketsVersion] = useState(0);
  const navigate = useNavigate();

  const fetchRefunds = async () => {
    try {
      const res = await axios.get(`${url}/api/refund/mine`, { headers: { token } });
      setRefunds(res.data.data);
      setStoreCredit(res.data.storeCredit);
    } catch {
      // Orders still show without refund details.
    }
  };

  const refundText = (refund) => {
    if (refund.status === "pending") return `Refund of ${formatPrice(refund.requestedAmount)} requested. Waiting for the restaurant to decide.`;
    if (refund.status === "rejected") return "The restaurant declined your refund request.";
    const where = refund.method === "card" ? "to your card" : "as store credit";
    if (refund.status === "processing") return `Refund of ${formatPrice(refund.refundedAmount)} approved. It is on its way ${where}.`;
    return `${formatPrice(refund.refundedAmount)} refunded ${where}.`;
  };


  const translateStatus = (statusRaw) => {
    const s = (statusRaw || "").toLowerCase();
    if (s.includes("awaiting")) return "Awaiting payment";
    if (s.includes("cancelled")) return "Cancelled";
    if (s.includes("delivered")) return "Delivered";
    if (s.includes("out for delivery")) return "Out for delivery";
    return "Food Processing";
  };

  const getIdTimestamp = (oid) => {
    if (!oid || typeof oid !== "string" || oid.length < 8) return 0;
    const hexTime = oid.slice(0, 8);
    return parseInt(hexTime, 16) * 1000;
  };

  const getOrderTimestamp = (order) => {
    const byDate = new Date(order?.date || 0).getTime() || 0;
    const byTimeline = Array.isArray(order?.statusTimeline) && order.statusTimeline.length
      ? new Date(order.statusTimeline[order.statusTimeline.length - 1]?.at || 0).getTime()
      : 0;
    const byId = getIdTimestamp(order?._id);
    return Math.max(byDate, byTimeline, byId);
  };

  const fetchOrders = async () => {
    fetchRefunds();
    try {
      setLoadingOrders(true);
      const res = await axios.post(
        `${url}/api/order/userorders`,
        {},
        { headers: { token } }
      );
      const arr = Array.isArray(res.data?.data) ? res.data.data : [];

      // attach ratings to orders
      let reviewsMap = {};
      try {
        const revRes = await axios.get(`${url}/api/review/list`, { headers: { token } });
        const revs = Array.isArray(revRes.data?.data) ? revRes.data.data : [];
        // keep the newest review for each order
        reviewsMap = revs.reduce((acc, r) => {
          if (!r.orderId) return acc;
          const key = r.orderId;
          const prev = acc[key];
          const prevTime = prev?._createdAt || 0;
          const curTime = new Date(r.createdAt || 0).getTime() || 0;
          if (!prev || curTime >= prevTime) {
            acc[key] = {
              ratingFood: r.ratingFood || r.rating, // older reviews
              ratingDriver: r.ratingDriver,
              ratingAvg: r.ratingAvg || r.rating,
              _createdAt: curTime,
            };
          }
          return acc;
        }, {});
      } catch (e) {
        // ignore review fetch errors in UI
      }

      const withRating = arr.map((o) => ({
        ...o,
        ...(reviewsMap[o._id] || {}),
      }));

      const sorted = [...withRating].sort((a, b) => getOrderTimestamp(b) - getOrderTimestamp(a));
      setData(sorted);
    } catch {
      setData([]);
    } finally {
      setLoadingOrders(false);
    }
  };

  useEffect(() => {
    if (!token) return;
    fetchOrders();
    window.addEventListener("orders-changed", fetchOrders);
    return () => window.removeEventListener("orders-changed", fetchOrders);
  }, [token]);

  const highlightLatest = () => {
    const el = latestRef.current;
    if (!el) return;
    el.classList.add("flash");
    setTimeout(() => el.classList.remove("flash"), 900);
  };

  const submitReview = async () => {
    const order = reviewModal.order;
    if (!order) return;
    const ratingFood = Number(reviewModal.ratingFood);
    const ratingDriver = Number(reviewModal.ratingDriver);
    if ([ratingFood, ratingDriver].some((r) => Number.isNaN(r) || r < 1 || r > 5)) {
      alert("Rating must be 1-5");
      return;
    }
    const comment = reviewModal.comment || "";
    setSubmitting(true);
    try {
      await axios.post(
        `${url}/api/review/add`,
        {
          orderId: order._id,
          restaurantId: order.items?.[0]?.restaurantId,
          rating: ratingFood,
          ratingDriver,
          comment,
        },
        { headers: { token } }
      );
      alert("Thanks! Your review will appear once it is approved.");
      setData((prev) =>
        prev.map((o) =>
          (o._id || "") === (order._id || "") ? { ...o, ratingFood, ratingDriver } : o
        )
      );
      setReviewModal({ open: false, order: null, ratingFood: 5, ratingDriver: 5, comment: "" });
    } catch (err) {
      alert(err?.response?.data?.message || "Cannot submit review");
    } finally {
      setSubmitting(false);
    }
  };

  const submitSupport = async () => {
    const order = supportModal.order;
    if (!order) return;
    const { subject, message } = supportModal;
    if (!subject?.trim() || !message?.trim()) {
      alert("Please enter a message");
      return;
    }
    setSubmitting(true);
    try {
      await axios.post(
        `${url}/api/support/create`,
        {
          orderId: order._id,
          subject,
          message,
        },
        { headers: { token } }
      );
      alert("Sent. Our answer will appear below your orders.");
      setTicketsVersion((v) => v + 1);
      setSupportModal({ open: false, order: null, subject: "", message: "" });
    } catch (err) {
      alert(err?.response?.data?.message || "Cannot create support ticket");
    } finally {
      setSubmitting(false);
    }
  };

  const renderStars = (count) => (
    <div className="stars-inline" aria-hidden>
      {[1, 2, 3, 4, 5].map((s) => (
        <span key={s} className={s <= count ? "star tiny active" : "star tiny"}>★</span>
      ))}
    </div>
  );

  const shortId = (order) => {
    const id = order?.orderRef || order?._id || "";
    if (!id) return "";
    return `#${id.slice(-6)}`;
  };

  return (
    <div className="my-orders">
      <div className="myorders-toolbar">
        <p className="myorders-hint">
          Latest order is at the top of the list.
        </p>
        <div className="toolbar-actions">
          {storeCredit > 0 && <span className="store-credit">Store credit: {formatPrice(storeCredit)}</span>}
          <button
            className="ghost-btn"
            onClick={fetchOrders}
            disabled={loadingOrders}
            title="Refresh"
          >
            {loadingOrders ? "Refreshing..." : "Refresh"}
          </button>
          <button
            className="jump-pill"
            onClick={highlightLatest}
            title="Scroll to recent orders"
            aria-label="Scroll to recent orders"
          >
            Recent Order
          </button>
        </div>
      </div>

      <h2 className="myordersp">My Orders</h2>

      <div className="container">
        {data.map((order, index) => {
          const isFirst = index === 0;
          const items = Array.isArray(order?.items) ? order.items : [];
          const status = (order?.status || "Food Processing").toLowerCase();
          let statusClass = "status-processing";
          if (status.includes("out for delivery")) statusClass = "status-out";
          else if (status.includes("delivered")) statusClass = "status-delivered";
          else if (status.includes("awaiting") || status.includes("cancelled")) statusClass = "status-inactive";

          const hasReview = status.includes("delivered");
          const canRefund = claimableParts(order, refunds).length > 0;
          const orderRefunds = refunds.filter((r) => r.orderId === order._id);
          const ratingFood = order?.ratingFood;
          const ratingDriver = order?.ratingDriver;
          const hasRating = ratingFood || ratingDriver;
          const avgRating = hasRating
            ? Math.round(((Number(ratingFood || 0) + Number(ratingDriver || 0)) / 2) * 10) / 10
            : null;

          return (
            <div
              key={order?._id || index}
              className="my-orders-order"
              ref={isFirst ? latestRef : null}
            >
              <img src={assets.parcel_icon} alt="" />
              <p>
                {items.map((item, i) => {
                  const displayName =
                    item?.name || "Item";
                  const piece = `${displayName} x ${item?.quantity ?? 0}`;
                  return i === items.length - 1 ? piece : piece + ", ";
                })}
                <span className="order-meta-line">
                  {shortId(order)} · {translateStatus(order?.status)}
                </span>
              </p>
              <p>{formatPrice(order?.amount ?? 0)}</p>
              <p>
                Items: {items.length}
              </p>
              <p className="status-cell">
                <span className={`status-badge ${statusClass}`}>
                  <span className="dot" aria-hidden />
                  {translateStatus(order?.status)}
                </span>
                {/* method hidden here to avoid duplicate row */}
              </p>
              {hasRating && (
                <div className="order-ratings">
                  <div className="rating-row">
                    <span>Food:</span>
                    {renderStars(Number(ratingFood || 0))}
                  </div>
                  <div className="rating-row">
                    <span>Driver:</span>
                    {renderStars(Number(ratingDriver || 0))}
                  </div>
                  <div className="rating-row">
                    <span>Average:</span>
                    {renderStars(Math.round(Number(avgRating || 0)))}
                  </div>
                  <div className="rating-row score">
                    <span>Score:</span>
                    <small className="avg-text">{avgRating || 0}/5</small>
                  </div>
                </div>
              )}

              <div className={`order-actions ${canRefund || !hasReview ? "dual" : "triple"}`}>
                <button
                  type="button"
                  className="action-btn"
                  onClick={() => navigate(`/profile?orderId=${order?.orderRef || order?._id || ""}`)}
                  disabled={submitting}
                >
                  Track
                </button>
                <button
                  type="button"
                  className="action-btn"
                  onClick={() => setSupportModal({ open: true, order, subject: `Order ${order._id}`, message: "" })}
                  disabled={submitting}
                >
                  Support
                </button>
                {canRefund && (
                  <button type="button" className="action-btn" onClick={() => setRefundOrder(order)} disabled={submitting}>
                    Refund
                  </button>
                )}
                {hasReview && (
                  <button
                    type="button"
                    className="action-btn secondary"
                    onClick={() => setReviewModal({ open: true, order, ratingFood: 5, ratingDriver: 5, comment: "" })}
                    disabled={submitting}
                  >
                    Review
                  </button>
                )}
              </div>
              {orderRefunds.map((refund) => (
                <p key={refund._id} className="refund-status">
                  {refundText(refund)}
                  {refund.decisionNote && <small>Restaurant&apos;s note: {refund.decisionNote}</small>}
                </p>
              ))}
            </div>
          );
        })}
      </div>

      <SupportTickets url={url} token={token} version={ticketsVersion} />

      {refundOrder && (
        <RefundModal
          url={url}
          token={token}
          order={refundOrder}
          parts={claimableParts(refundOrder, refunds)}
          restaurants={restaurants}
          onClose={() => setRefundOrder(null)}
          onSent={() => {
            setRefundOrder(null);
            fetchRefunds();
          }}
        />
      )}

      {supportModal.open && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-card">
            <h3>Support request</h3>
            <label className="modal-label">
              Subject
              <input
                type="text"
                value={supportModal.subject}
                onChange={(e) => setSupportModal((m) => ({ ...m, subject: e.target.value }))}
              />
            </label>
            <label className="modal-label">
              Message
              <textarea
                rows="4"
                value={supportModal.message}
                onChange={(e) => setSupportModal((m) => ({ ...m, message: e.target.value }))}
              />
            </label>
            <div className="modal-actions">
              <button className="action-btn" onClick={() => setSupportModal({ open: false, order: null, subject: "", message: "" })}>
                Cancel
              </button>
              <button className="action-btn secondary" onClick={submitSupport} disabled={submitting}>
                Send
              </button>
            </div>
          </div>
        </div>
      )}

      {reviewModal.open && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-card">
            <h3>Rate your order</h3>
            <div className="rating-group">
              <p>Food quality</p>
              <div className="stars">
                {[1,2,3,4,5].map((star) => (
                  <button
                    key={`food-${star}`}
                    type="button"
                    className={star <= reviewModal.ratingFood ? "star active" : "star"}
                    onClick={() => setReviewModal((m) => ({ ...m, ratingFood: star }))}
                    aria-label={`${star} ${"stars for food"}`}
                  >
                    ★
                  </button>
                ))}
              </div>
            </div>
            <div className="rating-group">
              <p>Driver / delivery</p>
              <div className="stars">
                {[1,2,3,4,5].map((star) => (
                  <button
                    key={`driver-${star}`}
                    type="button"
                    className={star <= reviewModal.ratingDriver ? "star active" : "star"}
                    onClick={() => setReviewModal((m) => ({ ...m, ratingDriver: star }))}
                    aria-label={`${star} ${"stars for driver"}`}
                  >
                    ★
                  </button>
                ))}
              </div>
            </div>
            <label className="modal-label">
              Comment
              <textarea
                rows="4"
                value={reviewModal.comment}
                onChange={(e) => setReviewModal((m) => ({ ...m, comment: e.target.value }))}
              />
            </label>
            <div className="modal-actions">
              <button className="action-btn" onClick={() => setReviewModal({ open: false, order: null, ratingFood: 5, ratingDriver: 5, comment: "" })}>
                Cancel
              </button>
              <button className="action-btn secondary" onClick={submitReview} disabled={submitting}>
                Submit
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default MyOrders;
