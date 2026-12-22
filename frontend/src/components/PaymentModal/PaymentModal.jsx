import { useContext, useMemo, useState } from "react";
import "./PaymentModal.css";
import axios from "axios";
import { StoreContext } from "../../context/StoreContext";
import { DELIVERY_FEE, formatPrice } from "../../utils/money";
import { useNavigate } from "react-router-dom";

const PaymentModal = ({ onClose, draft }) => {
  const { cartItems, food_list, getTotalCartAmount, url, token, setCartItems } =
    useContext(StoreContext);
  const navigate = useNavigate();
  const [method, setMethod] = useState("card");
  const [loading, setLoading] = useState(false);

  const data = useMemo(() => {
    if (draft?.items && draft?.amount !== undefined) return draft;
    const items = [];
    food_list.forEach((item) => {
      const qty = cartItems[item._id] || 0;
      if (qty > 0) items.push({ ...item, quantity: qty });
    });
    const sub = getTotalCartAmount?.() || 0;
    const deliveryFee = items.length ? DELIVERY_FEE : 0;
    return {
      address: {},
      items,
      amount: sub + deliveryFee,
      subTotal: sub,
      deliveryFee,
      promoDiscount: 0,
      deliveryType: "driver",
    };
  }, [draft, food_list, cartItems, getTotalCartAmount]);

  const subtotal = Number(data.subTotal ?? data.amount ?? 0);
  const delivery = Number(data.deliveryFee || 0);
  const discount = Number(data.promoDiscount || 0);
  const total = Number(data.total ?? data.amount ?? subtotal + delivery - discount);

  const handleClose = () => {
    onClose?.();
  };

  const finishOrder = (message) => {
    setCartItems?.({});
    alert(message);
    navigate("/myorders");
    handleClose();
  };

  const place = async () => {
    if (!data.items?.length) {
      alert("Cart is empty...");
      handleClose();
      return;
    }

    const payload = {
      address: data.address || {},
      items: data.items.map((i) => ({
        foodId: i._id,
        name: i.name,
        price: i.price,
        quantity: i.quantity,
        restaurantId: i.restaurantId,
      })),
      amount: total,
      subTotal: subtotal,
      deliveryFee: delivery,
      promoCode: data.promoCode,
      promoDiscount: discount,
      deliveryType: data.deliveryType || "driver",
      total,
      paymentMethod: method,
    };

    if (method === "card") {
      setLoading(true);
      try {
        const res = await axios.post(`${url}/api/order/place`, payload, { headers: { token } });
        window.location.href = res.data.session_url;
      } catch (err) {
        alert(err?.response?.data?.message || err.message || "Unable to create order.");
      } finally {
        setLoading(false);
      }
      return;
    }

    setLoading(true);
    try {
      await axios.post(`${url}/api/order/place-cod`, payload, { headers: { token } });
      finishOrder("Order Successful (COD)");
    } catch (err) {
      alert(err?.response?.data?.message || "COD Order failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="payment-modal" role="dialog" aria-modal="true">
      <div className="payment-box">
        <div className="payment-header">
          <h3>Payment</h3>
          <button className="close" onClick={handleClose} aria-label="Close">
            ×
          </button>
        </div>

        <div className="payment-content">
          <div className="summary card">
            <p className="section-title">Order Summary</p>
            <ul className="items">
              {data.items?.map((it, idx) => {
                const title = it.name;
                return (
                  <li key={idx}>
                    <span>{title}</span>
                    <span>x{it.quantity}</span>
                    <span>{formatPrice(it.price)}</span>
                  </li>
                );
              })}
              {!data.items?.length && <li className="muted">No items</li>}
            </ul>

            <div className="totals">
              <div className="row">
                <span>Subtotal</span>
                <span>{formatPrice(subtotal)}</span>
              </div>
              <div className="row">
                <span>Delivery</span>
                <span>{formatPrice(delivery)}</span>
              </div>
              <div className="row">
                <span>Discount</span>
                <span>-{formatPrice(discount)}</span>
              </div>
              <div className="row total">
                <b>Total</b>
                <b>{formatPrice(total)}</b>
              </div>
            </div>
          </div>

          <div className="methods card">
            <p className="section-title">Payment Method</p>

            <label className="pm-option">
              <input
                type="radio"
                name="pm"
                value="card"
                checked={method === "card"}
                onChange={() => setMethod("card")}
              />
              <span>Pay online</span>
            </label>

            <label className="pm-option">
              <input
                type="radio"
                name="pm"
                value="cod"
                checked={method === "cod"}
                onChange={() => setMethod("cod")}
              />
              <span>Cash on Delivery (COD)</span>
            </label>

            <button
              className="pay-btn"
              onClick={place}
              disabled={loading || !data.items?.length}
              title="Confirm and place order"
            >
              {loading ? "Processing..." : "Confirm Payment"}
            </button>

            <button className="back-btn" type="button" onClick={handleClose}>
              Cancel
            </button>
          </div>
        </div>
      </div>

    </div>
  );
};

export default PaymentModal;
