import { useEffect, useMemo, useState } from "react";
import axios from "axios";
import "./RefundModal.css";
import { REASONS } from "../../utils/refunds";

const MAX_PHOTOS = 3;
const MAX_BYTES = 5 * 1024 * 1024;
const TYPES = ["image/jpeg", "image/png", "image/webp"];

const RefundModal = ({ url, token, order, parts, restaurants, onClose, onSent }) => {
  const [restaurantId, setRestaurantId] = useState(parts[0].restaurantId);
  const part = parts.find((p) => p.restaurantId === restaurantId);
  const [quantities, setQuantities] = useState({});
  const [reason, setReason] = useState("");
  const [description, setDescription] = useState("");
  const [photos, setPhotos] = useState([]);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  // One key for this form, so a double click or a retry is still one request.
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  const previews = useMemo(() => photos.map((photo) => URL.createObjectURL(photo)), [photos]);
  useEffect(() => () => previews.forEach((preview) => URL.revokeObjectURL(preview)), [previews]);

  const nameOf = (id) => restaurants.find((r) => r._id === id)?.name || "Restaurant";
  const nothingArrived = reason === "not_received";
  const reasons = Object.entries(REASONS).filter(([key]) => key !== "not_received" || part.untouched);

  const addPhotos = (event) => {
    const chosen = [...event.target.files];
    event.target.value = "";
    if (chosen.some((file) => !TYPES.includes(file.type))) return setError("Photos must be JPG, PNG or WebP images.");
    if (chosen.some((file) => file.size > MAX_BYTES)) return setError("Each photo must be 5 MB or smaller.");
    if (photos.length + chosen.length > MAX_PHOTOS) return setError(`You can add up to ${MAX_PHOTOS} photos.`);
    setError("");
    setPhotos([...photos, ...chosen]);
  };

  const submit = async (event) => {
    event.preventDefault();
    const items = Object.entries(quantities)
      .filter(([, quantity]) => quantity > 0)
      .map(([foodId, quantity]) => ({ foodId, quantity }));
    if (!reason) return setError("Choose what went wrong.");
    if (!nothingArrived && !items.length) return setError("Choose at least one dish.");
    if (!description.trim()) return setError("Tell the restaurant what happened.");
    if (!nothingArrived && !photos.length) return setError("Please add a photo of the food.");

    const form = new FormData();
    form.set("orderId", order._id);
    form.set("restaurantId", restaurantId);
    form.set("items", JSON.stringify(nothingArrived ? [] : items));
    form.set("reason", reason);
    form.set("description", description.trim());
    form.set("idempotencyKey", idempotencyKey);
    photos.forEach((photo) => form.append("photos", photo));

    setError("");
    setSending(true);
    try {
      await axios.post(`${url}/api/refund/request`, form, { headers: { token } });
      onSent();
    } catch (err) {
      setError(err.response?.data?.message || "Could not send your request. Please try again.");
      setSending(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="refund-title">
      <form className="modal-card refund-modal" onSubmit={submit}>
        <h3 id="refund-title">Request a refund</h3>
        <p className="refund-hint">The restaurant looks at every request and decides. You will see the answer in My Orders.</p>

        {parts.length > 1 && (
          <label className="modal-label">
            Restaurant
            <select
              value={restaurantId}
              onChange={(e) => {
                setRestaurantId(e.target.value);
                setQuantities({});
                setReason("");
              }}
            >
              {parts.map((p) => <option key={p.restaurantId} value={p.restaurantId}>{nameOf(p.restaurantId)}</option>)}
            </select>
          </label>
        )}

        <label className="modal-label">
          What went wrong?
          <select value={reason} onChange={(e) => setReason(e.target.value)}>
            <option value="" disabled>Choose a reason</option>
            {reasons.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>

        {!nothingArrived && (
          <fieldset className="refund-items">
            <legend>Which dishes?</legend>
            {part.items.map((item) => (
              <label key={item.foodId} className="refund-item">
                <span>{item.name}</span>
                <select
                  value={quantities[item.foodId] || 0}
                  onChange={(e) => setQuantities({ ...quantities, [item.foodId]: Number(e.target.value) })}
                >
                  {Array.from({ length: item.quantity + 1 }, (_, n) => (
                    <option key={n} value={n}>{n === 0 ? "None" : `${n} of ${item.quantity}`}</option>
                  ))}
                </select>
              </label>
            ))}
          </fieldset>
        )}

        <label className="modal-label">
          What happened?
          <textarea rows="3" maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>

        <div className="refund-photos">
          <span className="refund-photos-title">
            Photo of the food {nothingArrived ? "(not needed)" : "(required)"}
          </span>
          {!nothingArrived && <small className="refund-photos-note">Its location is removed. An AI describes it for the restaurant, and the owner decides.</small>}
          <div className="refund-photo-row">
            {photos.map((photo, i) => (
              <button
                key={previews[i]}
                type="button"
                className="refund-photo"
                aria-label={`Remove photo ${i + 1}`}
                onClick={() => setPhotos(photos.filter((p) => p !== photo))}
              >
                <img src={previews[i]} alt="" />
                <span aria-hidden>×</span>
              </button>
            ))}
            {photos.length < MAX_PHOTOS && (
              <label className="refund-add-photo">
                Add photo
                <input type="file" accept={TYPES.join(",")} multiple onChange={addPhotos} />
              </label>
            )}
          </div>
        </div>

        {error && <p className="refund-error" role="alert">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="action-btn" onClick={onClose} disabled={sending}>Cancel</button>
          <button type="submit" className="action-btn secondary" disabled={sending}>
            {sending ? "Sending..." : "Send request"}
          </button>
        </div>
      </form>
    </div>
  );
};

export default RefundModal;
