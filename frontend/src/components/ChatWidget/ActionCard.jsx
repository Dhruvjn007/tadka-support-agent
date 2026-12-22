import { useState } from "react";
import axios from "axios";

const MAX_PHOTOS = 3;
const MAX_BYTES = 5 * 1024 * 1024;

// The button the customer presses. It uses their own login: the assistant cannot press it.
const ActionCard = ({ action, url, token, onDone }) => {
  const [photos, setPhotos] = useState([]);
  const [state, setState] = useState("open"); // open, busy, closed
  const [error, setError] = useState("");
  const headers = { token };

  const choosePhotos = (event) => {
    const files = [...event.target.files];
    if (files.length > MAX_PHOTOS) return setError(`Choose up to ${MAX_PHOTOS} photos.`);
    if (files.some((file) => file.size > MAX_BYTES)) return setError("Each photo must be 5 MB or smaller.");
    setError("");
    setPhotos(files);
  };

  const confirm = async () => {
    if (action.needsPhoto && !photos.length) return setError("Please add a photo of the food.");
    setState("busy");
    setError("");
    const form = new FormData();
    photos.forEach((photo) => form.append("photos", photo));
    try {
      const { data } = await axios.post(`${url}/api/agent/actions/${action.actionId}/confirm`, form, { headers });
      setState("closed");
      onDone(data.message);
    } catch (err) {
      setError(err.response?.data?.message || "Could not do this. Please try again.");
      setState("open");
    }
  };

  const dismiss = () => {
    setState("closed");
    axios.post(`${url}/api/agent/actions/${action.actionId}/dismiss`, {}, { headers }).catch(() => {});
  };

  return (
    <div className="chat-action">
      <p>{action.summary}</p>
      {state !== "closed" && (
        <>
          {action.needsPhoto && <small>The photo&apos;s location is removed. An AI describes it for the restaurant, and the owner decides. A short summary of this chat goes with it.</small>}
          {action.needsPhoto && (
            <label className="chat-photo">
              {photos.length ? `${photos.length} photo${photos.length > 1 ? "s" : ""} added` : "Add a photo of the food"}
              <input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={choosePhotos} />
            </label>
          )}
          {error && <p className="chat-error" role="alert">{error}</p>}
          <div className="chat-action-buttons">
            <button type="button" className="chat-confirm" disabled={state === "busy"} onClick={confirm}>
              {state === "busy" ? "Please wait..." : action.type === "cancel_order" ? "Yes, cancel order" : "Send request"}
            </button>
            <button type="button" className="chat-plain" disabled={state === "busy"} onClick={dismiss}>Not now</button>
          </div>
        </>
      )}
    </div>
  );
};

export default ActionCard;
