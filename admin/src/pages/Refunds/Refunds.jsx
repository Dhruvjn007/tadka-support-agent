import { useCallback, useEffect, useState } from 'react'
import axios from 'axios'
import { toast } from 'react-toastify'
import '../Orders/Orders.css'
import './Refunds.css'
import useAuth, { buildAuthHeaders } from '../../auth/useAuth.jsx'
import useUI from '../../ui/useUI.jsx'

const REASONS = {
  missing_item: 'A dish was missing',
  wrong_item: 'Wrong dish',
  bad_quality: 'Bad or cold food',
  damaged: 'Spilled or damaged',
  not_received: 'Order never arrived',
}
const STATUS = {
  pending: { label: 'Waiting for you', className: 'status-processing' },
  processing: { label: 'Approved, payment not sent', className: 'status-out' },
  refunded: { label: 'Refunded', className: 'status-delivered' },
  rejected: { label: 'Rejected', className: 'status-out' },
}

const LEVELS = {
  low: 'Nothing unusual found',
  unclear: 'Photo is hard to judge',
  medium: 'Worth a closer look',
  high: 'Please check carefully',
}

const when = (date) =>
  date ? new Date(date).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : 'unknown'

const OrderFacts = ({ refund }) => {
  const { formatMoney } = useUI()
  const { order } = refund
  return (
    <details className="refund-order">
      <summary>Order and timeline</summary>
      <ul>
        {order.items.map((item) => <li key={item.name}>{item.name} x {item.quantity}, {formatMoney(item.price)} each</li>)}
      </ul>
      <p>
        Paid {formatMoney(order.total)} ({order.paymentMethod})
        {order.refundedAmount > 0 && `, ${formatMoney(order.refundedAmount)} already refunded`}
      </p>
      <p>Ordered {when(order.placedAt)}. Delivered {when(order.deliveredAt)}. Refund asked {when(refund.createdAt)}.</p>
    </details>
  )
}

const Hints = ({ check, hasPhoto }) => (
  <div className={`refund-hints refund-hints--${check.level || 'low'}`}>
    <p className="refund-hints__title">{check.level ? LEVELS[check.level] : 'Checking...'}</p>
    {check.suggestion && <p><strong>Suggestion:</strong> {check.suggestion}</p>}
    {check.description && <p className="refund-text">{check.description}</p>}
    {check.reasons.length > 0 && <ul>{check.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>}
    {hasPhoto && check.state === 'waiting' && <p className="muted">AI is still looking at the photo. You can decide without it.</p>}
    {hasPhoto && check.state === 'unavailable' && <p className="muted">AI could not look at the photo.</p>}
    <p className="muted">Automatic hints that can be wrong. The customer does not see them. You decide.</p>
  </div>
)

// Photos are private, so they are fetched with the login token instead of a plain link.
const Photo = ({ src, headers, label }) => {
  const [image, setImage] = useState(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let active = true
    let objectUrl
    axios.get(src, { headers, responseType: 'blob' })
      .then((res) => {
        if (!active) return
        objectUrl = URL.createObjectURL(res.data)
        setImage(objectUrl)
      })
      .catch(() => active && setFailed(true))
    return () => {
      active = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src])

  if (failed) return <div className="refund-photo">Photo unavailable</div>
  if (!image) return <div className="refund-photo">Loading...</div>
  return (
    <a className="refund-photo" href={image} target="_blank" rel="noreferrer">
      <img src={image} alt={label} />
    </a>
  )
}

const Decision = ({ refund, onDecide, busy }) => {
  const { formatMoney } = useUI()
  const [amount, setAmount] = useState(String(refund.requestedAmount))
  const [note, setNote] = useState('')

  return (
    <div className="delivery-box">
      <div className="refund-fields">
        <div className="delivery-row">
          <label htmlFor={`amount-${refund._id}`}>Amount (up to {formatMoney(refund.requestedAmount)})</label>
          <input
            id={`amount-${refund._id}`}
            type="number"
            min="0.01"
            step="0.01"
            max={refund.requestedAmount}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </div>
        <div className="delivery-row">
          <label htmlFor={`note-${refund._id}`}>Note to the customer</label>
          <input
            id={`note-${refund._id}`}
            type="text"
            maxLength={500}
            placeholder="Needed if you reject or lower the amount"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
      </div>
      <div className="delivery-actions">
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => onDecide(refund, { decision: 'reject', note })}>
          Reject
        </button>
        <button type="button" className="btn-primary" disabled={busy} onClick={() => onDecide(refund, { decision: 'approve', amount: Number(amount), note })}>
          Approve refund
        </button>
      </div>
    </div>
  )
}

const Refunds = ({ url, onChange }) => {
  const { token, role } = useAuth()
  const { t, formatMoney } = useUI()
  const headers = buildAuthHeaders(token)
  const [refunds, setRefunds] = useState(null)
  const [status, setStatus] = useState('pending')
  const [busyId, setBusyId] = useState(null)

  const load = useCallback(async () => {
    try {
      const params = status === 'all' ? {} : { status }
      const res = await axios.get(`${url}/api/refund/list`, { params, headers: buildAuthHeaders(token) })
      setRefunds(res.data.data)
    } catch (err) {
      setRefunds([])
      toast.error(err.response?.data?.message || 'Cannot fetch refunds')
    }
  }, [url, token, status])

  useEffect(() => { load() }, [load])

  // Photo checks take a moment, so look again while one is running.
  const checking = refunds?.some((refund) => refund.check?.state === 'waiting')
  useEffect(() => {
    if (!checking) return undefined
    const timer = setInterval(load, 10000)
    return () => clearInterval(timer)
  }, [checking, load])

  const send = async (refund, action, body) => {
    setBusyId(refund._id)
    try {
      const res = await axios.post(`${url}/api/refund/${refund._id}/${action}`, body, { headers })
      const result = res.data.data
      if (result.status === 'processing') toast.warn('Approved, but the payment provider did not respond. Send it again from "Approved, payment not sent".')
      else toast.success(result.status === 'rejected' ? 'Request rejected' : `${formatMoney(result.refundedAmount)} refunded`)
    } catch (err) {
      toast.error(err.response?.data?.message || 'Network error')
    }
    setBusyId(null)
    onChange()
    load()
  }

  return (
    <div className="order add">
      <div className="orders-head">
        <div>
          <p className="eyebrow">{t('refunds')}</p>
          <h3 className="h3">REFUND REQUESTS</h3>
        </div>
        <div className="filter-row">
          <label className="muted" htmlFor="refund-status">Show</label>
          <select id="refund-status" className="select-filter" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="pending">Waiting</option>
            <option value="processing">Approved, payment not sent</option>
            <option value="refunded">Refunded</option>
            <option value="rejected">Rejected</option>
            <option value="all">All</option>
          </select>
        </div>
      </div>

      {role === 'admin' && <p className="muted">Each restaurant&apos;s owner decides its refunds. Admins can only look.</p>}
      {refunds === null && <p className="muted">{t('loading')}</p>}
      {refunds?.length === 0 && <p className="muted">No refund requests here.</p>}

      <div className="order-list">
        {refunds?.map((refund) => (
          <div key={refund._id} className="order-card">
            <div className="order-card__header">
              <div className="pill-order-id">Order #{refund.orderId.slice(-6)}</div>
              <span className={`refund-badge ${STATUS[refund.status].className}`}>
                {refund.status === 'pending' && role === 'admin' ? 'Waiting for the owner' : STATUS[refund.status].label}
              </span>
            </div>

            <div className="order-card__grid">
              <div>
                <p className="order-item-food">{refund.items.map((i) => `${i.name} x ${i.quantity}`).join(', ')}</p>
                <p className="order-item-name"><span className="label">Reason:</span>{REASONS[refund.reason]}</p>
                <p className="order-item-name"><span className="label">Customer:</span>{refund.customerName}</p>
                <p className="order-item-name refund-text">{refund.description}</p>
                {refund.chatSummary && <p className="order-item-name refund-text"><span className="label">From the chat (written by AI):</span>{refund.chatSummary}</p>}
              </div>
              <div className="order-meta">
                <p>Asked for: {formatMoney(refund.requestedAmount)}</p>
                {refund.refundedAmount > 0 && <p>Approved: {formatMoney(refund.refundedAmount)}</p>}
                <p className="muted">{refund.method === 'card' ? 'Goes back to the card' : 'Cash order: store credit'}</p>
                <p className="muted">{refund.restaurantName}</p>
                <p className="muted">Requests in 30 days: {refund.requestsLast30Days}</p>
              </div>
            </div>

            {refund.order && <OrderFacts refund={refund} />}

            {refund.photoCount > 0 ? (
              <div className="refund-photos">
                {Array.from({ length: refund.photoCount }, (_, i) => (
                  <Photo key={i} src={`${url}/api/refund/${refund._id}/photos/${i}`} headers={headers} label={`Food photo ${i + 1}`} />
                ))}
              </div>
            ) : <p className="muted">No photo: the customer says nothing arrived.</p>}

            {refund.check && <Hints check={refund.check} hasPhoto={refund.photoCount > 0} />}

            {refund.decisionNote && <p className="order-item-name"><span className="label">Note:</span>{refund.decisionNote}</p>}
            {refund.status === 'pending' && role === 'restaurantOwner' && (
              <Decision refund={refund} busy={busyId === refund._id} onDecide={(r, body) => send(r, 'decide', body)} />
            )}
            {refund.status === 'processing' && (
              <div className="delivery-actions">
                <button type="button" className="btn-primary" disabled={busyId === refund._id} onClick={() => send(refund, 'retry')}>Send payment again</button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

export default Refunds
