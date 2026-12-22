import { useContext } from "react";
import "./FoodItem.css";
import { StoreContext } from "../../context/StoreContext";
import { LOCAL_MAP } from "../../assets/localImages";
import { assets } from "../../assets/assets";
import { formatPrice } from "../../utils/money";

function getImgSrc(image, baseUrl) {
  if (!image) return "/food_item_2.png";
  if (LOCAL_MAP[image]) return LOCAL_MAP[image];
  if (typeof image === "string" && image.startsWith("http")) return image;
  const API_URL = import.meta.env.VITE_API_URL || "http://localhost:5000";
  const apiBase = baseUrl || API_URL;
  return `${apiBase}/images/${image}`;
}

function FoodItem({
  id,
  name,
  price,
  description,
  image,
  restaurantName,
  restaurantAddress,
  eta,
}) {
  const { cartItems, addToCart, removeFromCart, url } = useContext(StoreContext);
  const src = getImgSrc(image, url);
  const qty = cartItems?.[id] || 0;


  return (
    <div className="food-item">
      <div className="food-item-img-container">
        <img
          className="food-item-image"
          src={src}
          alt={name || ""}
          loading="lazy"
          decoding="async"
          onError={(e) => {
            e.currentTarget.src = "/food_item_2.png";
          }}
        />
      </div>

      <div className="food-item-info">
        <div className="food-item-name-rating">
          <p className="namewe" title={name || ""}>
            {name}
          </p>
          <img className="ratingstars" src={assets.rating_starts} alt="" aria-hidden="true" />
        </div>

        <p className="food-item-desc">{description}</p>

        <div className="food-meta-inline">
          {restaurantName ? (
            <div className="meta-item" title={restaurantName}>
              Restaurant: {restaurantName}
            </div>
          ) : null}
          {restaurantAddress ? (
            <div className="meta-item" title={restaurantAddress}>
              Address: {restaurantAddress}
            </div>
          ) : null}
          {eta ? (
            <div className="meta-item">
              ETA: {eta}
            </div>
          ) : null}
        </div>

        <div className="food-item-bottom">
          <p className="food-item-price">{formatPrice(price)}</p>

          {qty === 0 ? (
            <button
              className="inline-add-btn"
              onClick={() => addToCart(id)}
              aria-label="Add to cart"
              title="Add to cart"
              type="button"
            >
              Add
            </button>
          ) : (
            <div className="inline-counter" aria-label="Quantity">
              <button
                type="button"
                className="ctr-btn"
                onClick={() => removeFromCart(id)}
                aria-label="Decrease"
                title="Decrease"
              >
                &minus;
              </button>
              <span className="ctr-qty">{qty}</span>
              <button
                type="button"
                className="ctr-btn"
                onClick={() => addToCart(id)}
                aria-label="Increase"
                title="Increase"
              >
                +
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default FoodItem;
