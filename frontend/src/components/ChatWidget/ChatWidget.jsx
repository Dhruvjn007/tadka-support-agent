import { useContext, useEffect, useRef, useState } from "react";
import "./ChatWidget.css";
import { StoreContext } from "../../context/StoreContext";
import ActionCard from "./ActionCard";
import { useAgent } from "./useAgent";

const STORAGE_KEY = "tadka_chat";
const MAX_CHARS = 1000;
const CHECK_OPEN_MS = 15000;
const CHECK_CLOSED_MS = 60000;
const FROM_PEOPLE = { restaurant: "Restaurant", support: "Tadka support team" };
const WELCOME = {
  from: "assistant",
  text: "Hi! I'm Tadka's AI assistant, not a person. I can find dishes, change your cart, track or cancel an order, or ask for a refund.",
};

const ChatWidget = ({ onLogin }) => {
  const { url, token, loadCartData } = useContext(StoreContext);
  const { send, loadHistory } = useAgent(url, token);
  const [open, setOpen] = useState(false);
  const [chatId, setChatId] = useState(() => localStorage.getItem(STORAGE_KEY));
  const [messages, setMessages] = useState([WELCOME]);
  const [text, setText] = useState("");
  const [status, setStatus] = useState("");
  const [unread, setUnread] = useState(false);
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const loaded = useRef(false);

  const add = (message) => setMessages((all) => [...all, message]);
  // A decision or staff reply can arrive twice: from a check, and with the next answer.
  const addUpdates = (updates) =>
    setMessages((all) => [...all, ...updates.filter((update) => !all.some((message) => message.id === update.id))]);

  const startNew = () => {
    localStorage.removeItem(STORAGE_KEY);
    setUnread(false);
    setChatId(null);
    setMessages([WELCOME]);
  };

  // Another customer on the same browser must not see the last chat.
  const owner = useRef(token);
  useEffect(() => {
    if (owner.current && owner.current !== token) startNew();
    owner.current = token;
  }, [token]);

  useEffect(() => {
    if (!open || !token || !chatId || loaded.current) return;
    loaded.current = true;
    loadHistory(chatId)
      .then((history) => {
        setMessages([WELCOME, ...history]);
        const last = history.filter((message) => message.from in FROM_PEOPLE).at(-1);
        if (last) localStorage.setItem(`${STORAGE_KEY}_seen`, last.id);
      })
      .catch((error) => error.status === 404 && startNew());
  }, [open, token, chatId, loadHistory]);

  // Looks for a decision or a reply from a person while the customer waits, also when the window is closed.
  useEffect(() => {
    if (!token || !chatId || status) return undefined;
    const known = `${STORAGE_KEY}_seen`;
    const check = async () => {
      if (document.hidden) return;
      try {
        const updates = (await loadHistory(chatId)).filter((message) => message.from in FROM_PEOPLE);
        const last = updates.at(-1)?.id;
        if (!last) return;
        if (open) {
          if (loaded.current) addUpdates(updates);
          if (localStorage.getItem(known) !== last) window.dispatchEvent(new Event("orders-changed"));
          localStorage.setItem(known, last);
        } else setUnread(localStorage.getItem(known) !== last);
      } catch {
        // The next check tries again.
      }
    };
    if (!open) check();
    else setUnread(false);
    const timer = setInterval(check, open ? CHECK_OPEN_MS : CHECK_CLOSED_MS);
    return () => clearInterval(timer);
  }, [token, chatId, status, open, loadHistory]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages, status, open]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  const submit = async (event) => {
    event?.preventDefault();
    const message = text.trim();
    if (!message || status) return;
    setText("");
    add({ from: "customer", text: message });
    setStatus("Thinking");
    loaded.current = true;
    const actions = [];
    try {
      await send(message, chatId, (update) => {
        if (update.type === "chat") {
          setChatId(update.chatId);
          localStorage.setItem(STORAGE_KEY, update.chatId);
        } else if (update.type === "update") {
          addUpdates([update]);
          localStorage.setItem(`${STORAGE_KEY}_seen`, update.id);
        } else if (update.type === "status") setStatus(update.text);
        else if (update.type === "cart") loadCartData(token);
        else if (update.type === "action") actions.push(update.action);
        else if (update.type === "reply") add({ from: "assistant", text: update.text });
      });
      actions.forEach((action) => add({ from: "action", action }));
      window.dispatchEvent(new Event("orders-changed")); // a ticket may have been opened
    } catch (error) {
      add({ from: "error", text: error.message || "The connection was lost. Please try again." });
    }
    setStatus("");
    inputRef.current?.focus();
  };

  if (!open) {
    return <button type="button" className="chat-open" onClick={() => setOpen(true)}>{unread ? "Help: new reply" : "Help"}</button>;
  }

  return (
    <section className="chat" aria-label="Support chat" onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
      <header>
        <div>
          <strong>Tadka assistant</strong>
          <span>AI, can make mistakes</span>
        </div>
        <button type="button" onClick={startNew} disabled={Boolean(status)}>New chat</button>
        <button type="button" onClick={() => setOpen(false)} aria-label="Close chat">×</button>
      </header>

      <div className="chat-list" ref={listRef} role="log" aria-live="polite">
        {messages.map((message, i) =>
          message.from === "action" ? (
            <ActionCard
              key={message.action.actionId}
              action={message.action}
              url={url}
              token={token}
              onDone={(result) => {
                add({ from: "assistant", text: result });
                window.dispatchEvent(new Event("orders-changed")); // My Orders reloads if it is open
              }}
            />
          ) : (
            <p key={message.id || i} className={`chat-message ${message.from}`}>
              {FROM_PEOPLE[message.from] && <strong>{FROM_PEOPLE[message.from]}</strong>}
              {message.text}
            </p>
          )
        )}
        {status && <p className="chat-status">{status}...</p>}
      </div>

      {token ? (
        <form onSubmit={submit}>
          <textarea
            ref={inputRef}
            rows="2"
            maxLength={MAX_CHARS}
            aria-label="Your message"
            placeholder="Write a message"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && submit(e)}
          />
          <button type="submit" disabled={Boolean(status) || !text.trim()}>Send</button>
        </form>
      ) : (
        <div className="chat-login">
          <button type="button" className="chat-confirm" onClick={onLogin}>Sign in to chat</button>
        </div>
      )}
    </section>
  );
};

export default ChatWidget;
