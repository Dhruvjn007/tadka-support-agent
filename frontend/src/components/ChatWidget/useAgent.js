import { useCallback, useRef } from "react";
import axios from "axios";

const AGENT_URL = import.meta.env.VITE_AGENT_URL || "http://localhost:8000";

export class AgentError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Talks to the assistant with a ten-minute token. The customer's own login goes only to the shop API.
export const useAgent = (url, token) => {
  const access = useRef({ owner: null, token: null, expires: 0 });

  const getAccess = useCallback(async (renew = false) => {
    const current = access.current;
    if (!renew && current.owner === token && current.expires > Date.now() + 60000) return current.token;
    try {
      const { data } = await axios.post(`${url}/api/agent/session`, {}, { headers: { token } });
      access.current = { owner: token, token: data.token, expires: Date.now() + data.expiresIn * 1000 };
      return data.token;
    } catch (error) {
      throw new AgentError(error.response?.status, error.response?.data?.message || "The assistant is not available right now.");
    }
  }, [url, token]);

  const request = useCallback(async (path, options = {}) => {
    for (const renew of [false, true]) {
      const agentToken = await getAccess(renew);
      let response;
      try {
        response = await fetch(`${AGENT_URL}${path}`, {
          ...options,
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${agentToken}` },
        });
      } catch {
        throw new AgentError(0, "The assistant is not available right now. You can use Support in My Orders.");
      }
      if (response.ok) return response;
      if (response.status === 401 && !renew) continue;
      const body = await response.json().catch(() => ({}));
      throw new AgentError(response.status, body.message || "Something went wrong. Please try again.");
    }
  }, [getAccess]);

  const loadHistory = useCallback(
    async (chatId) => (await (await request(`/chat/${chatId}`)).json()).messages,
    [request]
  );

  // Calls onEvent for each event while the assistant is working.
  const send = useCallback(async (message, chatId, onEvent) => {
    const response = await request("/chat", { method: "POST", body: JSON.stringify({ message, chatId: chatId || undefined }) });
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      buffer += value;
      const events = buffer.split("\n\n");
      buffer = events.pop();
      events.forEach((event) => onEvent(JSON.parse(event.slice("data: ".length))));
    }
  }, [request]);

  return { send, loadHistory };
};
