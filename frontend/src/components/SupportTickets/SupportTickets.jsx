import { useCallback, useEffect, useState } from "react";
import axios from "axios";
import "./SupportTickets.css";

const STATUS = { open: "Waiting for our team", in_progress: "Being handled", resolved: "Resolved", closed: "Closed" };

// The customer's questions to the support team, with the answers.
const SupportTickets = ({ url, token, version }) => {
  const [tickets, setTickets] = useState([]);
  const [drafts, setDrafts] = useState({});
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setTickets((await axios.get(`${url}/api/support/list`, { headers: { token } })).data.data);
    } catch {
      // Orders still show without the tickets.
    }
  }, [url, token]);

  useEffect(() => {
    if (!token) return undefined;
    load();
    window.addEventListener("orders-changed", load);
    return () => window.removeEventListener("orders-changed", load);
  }, [token, version, load]);

  const reply = async (event, id) => {
    event.preventDefault();
    const message = (drafts[id] || "").trim();
    if (!message) return;
    setError("");
    try {
      await axios.post(`${url}/api/support/reply`, { id, message }, { headers: { token } });
      setDrafts((all) => ({ ...all, [id]: "" }));
      load();
    } catch (err) {
      setError(err.response?.data?.message || "Could not send this. Please try again.");
    }
  };

  if (!tickets.length) return null;
  return (
    <section aria-label="Support">
      <h2 className="myordersp">Support</h2>
      {error && <p role="alert">{error}</p>}
      {tickets.map((ticket) => (
        <details key={ticket._id} className="support-ticket">
          <summary>#{ticket._id.slice(-6)} · {STATUS[ticket.status]} · {ticket.subject}</summary>
          <p><strong>{ticket.chatId ? "Passed on from your chat" : "You"}</strong>{ticket.message}</p>
          {ticket.replies.map((item) => (
            <p key={item._id}><strong>{item.by === "admin" ? "Tadka support team" : "You"}</strong>{item.message}</p>
          ))}
          <form onSubmit={(event) => reply(event, ticket._id)}>
            <input
              aria-label="Your answer"
              placeholder="Write an answer"
              maxLength={1000}
              value={drafts[ticket._id] || ""}
              onChange={(event) => setDrafts((all) => ({ ...all, [ticket._id]: event.target.value }))}
            />
            <button type="submit" className="action-btn secondary">Send</button>
          </form>
        </details>
      ))}
    </section>
  );
};

export default SupportTickets;
