import { useEffect, useState, useContext, useMemo } from "react";
import "./PlaceOrder.css";
import { StoreContext } from "../../context/StoreContext";
import { useNavigate } from "react-router-dom";
import PaymentModal from "../../components/PaymentModal/PaymentModal";
import axios from "axios";
import { DELIVERY_FEE, formatPrice } from "../../utils/money";

const PlaceOrder = () => {
  const {
    getTotalCartAmount,
    token,
    food_list,
    cartItems,
  } = useContext(StoreContext);

  const savedEmail = (typeof window !== "undefined" && localStorage.getItem("userEmail")) || "";
  const savedPhone = (typeof window !== "undefined" && localStorage.getItem("userPhone")) || "";

  const [data, setData] = useState({
    firstName: "",
    lastName: "",
    email: savedEmail,
    street: "",
    city: "",
    state: "",
    zipcode: "",
    country: "India",
    phone: savedPhone,
  });

  const [showPayment, setShowPayment] = useState(false);
  const [draft, setDraft] = useState(null);
  const [promoCode, setPromoCode] = useState("");
  const [promoDiscount, setPromoDiscount] = useState(0);
  const [appliedCode, setAppliedCode] = useState("");
  const [applying, setApplying] = useState(false);
  const [promoMessage, setPromoMessage] = useState("");

  const navigate = useNavigate();

  const onChangeHandler = (event) => {
    const { name, value } = event.target;
    setData((prev) => ({ ...prev, [name]: value }));
  };

  const orderItems = useMemo(() => {
    const items = [];
    food_list.forEach((item) => {
      const qty = cartItems[item._id] || 0;
      if (qty > 0) items.push({ ...item, quantity: qty });
    });
    return items;
  }, [food_list, cartItems]);

  const subtotal = useMemo(() => getTotalCartAmount(), [getTotalCartAmount, cartItems, food_list]);
  const delivery = subtotal === 0 ? 0 : DELIVERY_FEE;
  const total = Math.max(0, Math.round((subtotal + delivery - promoDiscount) * 100) / 100);

  const applyPromo = async () => {
    if (!promoCode?.trim()) {
      setPromoMessage("Enter a promo code");
      return;
    }
    setApplying(true);
    try {
      const body = {
        code: promoCode.trim(),
        items: orderItems.map((i) => ({ foodId: i._id, quantity: i.quantity })),
      };
      const res = await axios.post(
        `${import.meta.env.VITE_API_URL || "http://localhost:5000"}/api/promo/apply`,
        body
      );
      if (res.data?.success) {
        setPromoDiscount(res.data.discount || 0);
        setAppliedCode(res.data.code);
        setPromoMessage(`Applied ${res.data.code}`);
      } else {
        setPromoDiscount(0);
        setPromoMessage(res.data?.message || "Promo not valid");
      }
    } catch (err) {
      setPromoDiscount(0);
      setPromoMessage(err?.response?.data?.message || "Cannot apply code");
    } finally {
      setApplying(false);
    }
  };

  const openPayment = (event) => {
    event.preventDefault();

    if (data?.phone) localStorage.setItem("userPhone", data.phone);

    const orderData = {
      address: data,
      items: orderItems,
      amount: total,
      subTotal: subtotal,
      deliveryFee: delivery,
      promoCode: appliedCode,
      promoDiscount,
      deliveryType: "driver",
    };

    setDraft(orderData);
    setShowPayment(true);
    document.body.classList.add("modal-open");
  };

  useEffect(() => {
    if (!token) {
      navigate("/cart");
    } else if (getTotalCartAmount() === 0) {
      navigate("/cart");
    }
  }, [token]);

  return (
    <>
      <form onSubmit={openPayment} className="place-order layout">
        <div className="place-order-left form-card">
          <h2 className="po-title">Delivery Information</h2>

          <div className="field-grid two">
            <div className="field">
              <label htmlFor="firstName">First Name</label>
              <input
                id="firstName"
                required
                name="firstName"
                value={data.firstName}
                onChange={onChangeHandler}
                type="text"
                placeholder="Asha"
              />
            </div>
            <div className="field">
              <label htmlFor="lastName">Last Name</label>
              <input
                id="lastName"
                required
                name="lastName"
                value={data.lastName}
                onChange={onChangeHandler}
                type="text"
                placeholder="Verma"
              />
            </div>
          </div>

          <div className="field">
            <label htmlFor="email">Email</label>
            <input
              id="email"
              required
              name="email"
              value={data.email}
              onChange={onChangeHandler}
              type="email"
              placeholder="you@example.com"
            />
          </div>

          <div className="field">
            <label htmlFor="street">Street</label>
            <input
              id="street"
              required
              name="street"
              value={data.street}
              onChange={onChangeHandler}
              type="text"
              placeholder="12 MG Road"
            />
          </div>

          <div className="field-grid two">
            <div className="field">
              <label htmlFor="city">City</label>
              <input
                id="city"
                required
                name="city"
                value={data.city}
                onChange={onChangeHandler}
                type="text"
                placeholder="City"
              />
            </div>
            <div className="field">
              <label htmlFor="state">State</label>
              <input
                id="state"
                required
                name="state"
                value={data.state}
                onChange={onChangeHandler}
                type="text"
                placeholder="State"
              />
            </div>
          </div>

          <div className="field-grid two">
            <div className="field">
              <label htmlFor="zipcode">PIN code</label>
              <input
                id="zipcode"
                required
                name="zipcode"
                value={data.zipcode}
                onChange={onChangeHandler}
                type="text"
                placeholder="302001"
              />
            </div>
            <div className="field">
              <label htmlFor="country">Country</label>
              <input
                id="country"
                required
                name="country"
                value={data.country}
                onChange={onChangeHandler}
                type="text"
                placeholder="Country"
              />
            </div>
          </div>

          <div className="field">
            <label htmlFor="phone">Phone</label>
            <input
              id="phone"
              required
              name="phone"
              value={data.phone}
              onChange={onChangeHandler}
              type="text"
              placeholder="+91 98765 43210"
            />
          </div>
        </div>

        <div className="place-order-right form-card">
          <h2 className="po-title">Order Summary</h2>

          <div className="summary-box fancy-border">
            <div className="row">
              <span>Subtotal</span>
              <span>{formatPrice(subtotal)}</span>
            </div>
            <div className="row">
              <span>Delivery Fee</span>
              <span>{formatPrice(delivery)}</span>
            </div>
            <div className="row">
              <span>Discount</span>
              <span>- {formatPrice(promoDiscount)}</span>
            </div>
            <div className="row total">
              <b>Total</b>
              <b>{formatPrice(total)}</b>
            </div>
          </div>

          <div className="field promo-field">
            <label htmlFor="promo">Promo code</label>
            <div className="promo-input-row">
              <input
                id="promo"
                type="text"
                value={promoCode}
                onChange={(e) => {
                  setPromoCode(e.target.value);
                  setPromoDiscount(0);
                  setAppliedCode("");
                  setPromoMessage("");
                }}
                placeholder="WELCOME10"
              />
              <button type="button" onClick={applyPromo} disabled={applying}>
                {applying ? "Applying..." : "Apply"}
              </button>
            </div>
            {promoMessage && <p className="promo-hint">{promoMessage}</p>}
          </div>

          <button type="submit" className="primary-btn" title="Go to checkout">
            Proceed to checkout
          </button>

          <div className="promo-card">
            <div className="promo-left">
              <span className="promo-emoji" aria-hidden>🍽️</span>
              <div>
                <p className="promo-title">
                  Thanks for letting Tadka feed your hunger!
                </p>
              </div>
            </div>
            <div className="promo-right">
              <p className="promo-text">
                Kick back and relax—deliciousness is on the way.
              </p>
            </div>
          </div>
        </div>
      </form>

      {showPayment && (
        <PaymentModal
          draft={draft}
          onClose={() => {
            setShowPayment(false);
            document.body.classList.remove("modal-open");
          }}
        />
      )}
    </>
  );
};

export default PlaceOrder;
