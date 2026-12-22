import { useCallback, useEffect, useState } from 'react'
import axios from 'axios'
import { toast } from 'react-toastify'
import '../Orders/Orders.css'
import '../Refunds/Refunds.css'
import './Support.css'
import useAuth, { buildAuthHeaders } from '../../auth/useAuth.jsx'

const STATUS = {
  open: { label: 'Waiting for you', className: 'status-processing' },
  in_progress: { label: 'Answered, not finished', className: 'status-out' },
  resolved: { label: 'Resolved', className: 'status-delivered' },
  closed: { label: 'Closed', className: 'status-out' },
}
const NAMES = { customer: 'Customer', assistant: 'AI assistant', support: 'Support team', restaurant: 'Restaurant' }

const Line = ({ from, by, children }) => (
  <p className={`ticket-line ${by === 'admin' ? 'ticket-line--admin' : ''}`}><strong>{from}</strong>{children}</p>
)

const Ticket = ({ ticket, busy, onReply, onStatus }) => {
  const [text, setText] = useState('')
  const finished = ['resolved', 'closed'].includes(ticket.status)

  const reply = async (event) => {
    event.preventDefault()
    if (text.trim() && (await onReply(ticket, text.trim()))) setText('')
  }

  return (
    <div className="order-card">
      <div className="order-card__header">
        <div className="pill-order-id">Ticket #{ticket._id.slice(-6)}</div>
        <span className={`refund-badge ${STATUS[ticket.status].className}`}>{STATUS[ticket.status].label}</span>
      </div>
      <p className="order-item-food">{ticket.subject}</p>
      <p className="muted">
        {ticket.userId?.name || 'Deleted customer'}
        {ticket.orderId && `, order #${ticket.orderId.slice(-6)}`}
        , {new Date(ticket.createdAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
        {ticket.chatId && ', from the chat'}
      </p>

      {ticket.transcript?.length > 0 && (
        <details className="ticket-history">
          <summary>Chat before it was handed over</summary>
          <div className="ticket-lines">
            {ticket.transcript.map((line, i) => <Line key={i} from={NAMES[line.from]}>{line.text}</Line>)}
          </div>
        </details>
      )}

      <div className="ticket-lines">
        <Line from={ticket.chatId ? 'Handed over from the chat' : 'Customer'}>{ticket.message}</Line>
        {ticket.replies.map((item) => (
          <Line key={item._id} by={item.by} from={item.by === 'admin' ? 'Support team' : 'Customer'}>{item.message}</Line>
        ))}
      </div>

      <form className="delivery-box" onSubmit={reply}>
        <label htmlFor={`reply-${ticket._id}`}>Your reply</label>
        <textarea
          id={`reply-${ticket._id}`}
          className="ticket-reply"
          maxLength={1000}
          placeholder={ticket.chatId ? 'The customer sees this in the chat and in My Orders' : 'The customer sees this in My Orders'}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="delivery-actions">
          {!finished && (
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => onStatus(ticket, 'resolved')}>Mark as resolved</button>
          )}
          <button type="submit" className="btn-primary" disabled={busy || !text.trim()}>Send reply</button>
        </div>
      </form>
    </div>
  )
}

const Support = ({ url, onChange }) => {
  const { token } = useAuth()
  const [tickets, setTickets] = useState(null)
  const [status, setStatus] = useState('active')
  const [busyId, setBusyId] = useState(null)

  const load = useCallback(async () => {
    try {
      setTickets((await axios.get(`${url}/api/support/list`, { headers: buildAuthHeaders(token) })).data.data)
    } catch (err) {
      setTickets((current) => current || [])
      toast.error(err.response?.data?.message || 'Cannot fetch support tickets')
    }
  }, [url, token])

  useEffect(() => {
    load()
    const timer = setInterval(load, 20000)
    return () => clearInterval(timer)
  }, [load])

  const send = async (ticket, path, body, done) => {
    setBusyId(ticket._id)
    let ok = false
    try {
      await axios.post(`${url}/api/support/${path}`, { id: ticket._id, ...body }, { headers: buildAuthHeaders(token) })
      toast.success(done)
      ok = true
    } catch (err) {
      toast.error(err.response?.data?.message || 'Network error')
    }
    setBusyId(null)
    onChange()
    load()
    return ok
  }

  const shown = tickets?.filter((ticket) => (['resolved', 'closed'].includes(ticket.status) ? 'finished' : 'active') === status)

  return (
    <div className="order add">
      <div className="orders-head">
        <div>
          <p className="eyebrow">Support</p>
          <h3 className="h3">CUSTOMER QUESTIONS</h3>
        </div>
        <div className="filter-row">
          <label className="muted" htmlFor="ticket-status">Show</label>
          <select id="ticket-status" className="select-filter" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="active">Not finished</option>
            <option value="finished">Finished</option>
          </select>
        </div>
      </div>
      <p className="muted">Refunds are decided by the restaurant&apos;s owner, so do not promise one here.</p>
      {tickets === null && <p className="muted">Loading...</p>}
      {shown?.length === 0 && <p className="muted">No questions here.</p>}
      <div className="order-list">
        {shown?.map((ticket) => (
          <Ticket
            key={ticket._id}
            ticket={ticket}
            busy={busyId === ticket._id}
            onReply={(item, message) => send(item, 'reply', { message }, 'Reply sent')}
            onStatus={(item, next) => send(item, 'status', { status: next }, 'Marked as resolved')}
          />
        ))}
      </div>
    </div>
  )
}

export default Support
