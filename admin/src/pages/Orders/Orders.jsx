import { useEffect, useState } from 'react'
import './Orders.css'
import { toast } from 'react-toastify'
import axios from 'axios'
import { assets } from '../../assets/assets'
import useAuth, { buildAuthHeaders } from '../../auth/useAuth.jsx'
import useUI from '../../ui/useUI.jsx'

const PHASES = [
  { key: 'at_restaurant', label: 'statusFoodProcessing' },
  { key: 'delivering', label: 'statusOutForDelivery' },
  { key: 'delivered', label: 'statusDelivered' },
]

const Orders = ({ url }) => {
  const { token, role, restaurantIds } = useAuth()
  const { t, formatMoney } = useUI()
  const [orders, setOrders] = useState([])
  const [openStatusId, setOpenStatusId] = useState(null)
  const [restaurants, setRestaurants] = useState([])
  const [selectedRestaurant, setSelectedRestaurant] = useState('all')
  const [drafts, setDrafts] = useState({})

  const fetchRestaurants = async () => {
    try {
      const headers = buildAuthHeaders(token)
      const res = await axios.get(url + '/api/restaurant/list', { headers })
      const data = res.data?.data || []
      const filtered = role === 'restaurantOwner'
        ? data.filter(r => restaurantIds.includes(r._id))
        : data
      setRestaurants(filtered)
      if (filtered.length && selectedRestaurant === 'all') setSelectedRestaurant(filtered[0]._id)
    } catch (err) {
      toast.error(err?.response?.data?.message || 'Cannot fetch restaurants')
    }
  }

  const fetchAllOrders = async () => {
    try {
      const params = {}
      if (selectedRestaurant !== 'all') params.restaurantId = selectedRestaurant
      const headers = buildAuthHeaders(token)
      const response = await axios.get(url + '/api/order/list', { params, headers })
      if (response.data?.success) {
        const data = response.data.data || []
        const ts = (o) => {
          if (o?.createdAt) return new Date(o.createdAt).getTime()
          if (o?._id && typeof o._id === 'string' && o._id.length >= 8) {
            return parseInt(o._id.substring(0, 8), 16) * 1000
          }
          return 0
        }
        data.sort((a, b) => ts(b) - ts(a))
        setOrders(data)
        // init drafts for delivery info
        const draftMap = {}
        data.forEach((o) => {
          const id = o?._id
          if (!id) return
          draftMap[id] = {
            phase: o.deliveryPhase || 'at_restaurant',
            driverId: o.driverId || '',
          }
        })
        setDrafts(draftMap)
      } else {
        toast.error(response.data?.message || 'Error fetching orders')
      }
    } catch (err) {
      toast.error(err?.response?.data?.message || err.message || 'Network error')
    }
  }

  const onChangeDraft = (orderId, field, value) => {
    setDrafts((prev) => ({
      ...prev,
      [orderId]: {
        phase: prev[orderId]?.phase || 'at_restaurant',
        driverId: prev[orderId]?.driverId || '',
        [field]: value,
      },
    }))
  }

  const saveDelivery = async (orderId, overridePhase) => {
    try {
      const draft = drafts[orderId] || {}
      const nextPhase = overridePhase || draft.phase || 'at_restaurant'
      if (!draft.driverId) {
        toast.error("Enter a driver ID first");
        return;
      }
      const headers = buildAuthHeaders(token)
      const response = await axios.patch(
        url + `/api/order/delivery/${orderId}`,
        {
          phase: nextPhase,
          restaurantId: selectedRestaurant === 'all' ? undefined : selectedRestaurant,
          driverId: draft.driverId,
        },
        { headers },
      )
      if (response.data?.success) {
        toast.success('Delivery updated')
        await fetchAllOrders()
      } else {
        toast.error(response.data?.message || 'Could not update delivery')
      }
    } catch (err) {
      toast.error(err?.response?.data?.message || err.message || 'Network error')
    }
  }

  useEffect(() => {
    fetchRestaurants()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    fetchAllOrders()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedRestaurant])

  return (
    <div className="order add">
      <div className="orders-head">
        <div>
          <p className="eyebrow">{t("orders")}</p>
          <h3 className="h3">{t("orderPage")?.toUpperCase()}</h3>
        </div>
        <div className="filter-row">
          <label className="muted">{t("restaurantFilter")}</label>
          <select
            className="select-filter"
            value={selectedRestaurant}
            onChange={(e) => setSelectedRestaurant(e.target.value)}
          >
            {role !== 'restaurantOwner' && <option value="all">{t("allRestaurants")}</option>}
            {restaurants.map((r) => (
              <option key={r._id} value={r._id}>{r.name}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="order-list">
        {orders.map((order, index) => {
          const items = Array.isArray(order?.items) ? order.items : []
          const addr = order?.address || {}
          const fullName = [addr.firstName, addr.lastName].filter(Boolean).join(' ') || 'Unknown'
          const street = addr.street ? `${addr.street},` : ''
          const cityLine = [addr.city, addr.state, addr.country, addr.zipcode].filter(Boolean).join(', ')
          const phone = addr.phone || 'N/A'
          const amount = Number(order?.amount ?? 0)
          const statusValue = order?.status || 'Food Processing'
          const deliveryPhase = order?.deliveryPhase || (statusValue?.toLowerCase().includes('delivered') ? 'delivered' : statusValue?.toLowerCase().includes('out for delivery') ? 'delivering' : 'at_restaurant')
          const statusClass =
            deliveryPhase === 'delivered'
              ? 'status-delivered'
              : deliveryPhase === 'delivering'
                ? 'status-out'
                : 'status-processing'

          const orderKey = order?._id || index
          const isOpen = openStatusId === orderKey

          const statusLabel = t(PHASES.find((p) => p.key === deliveryPhase)?.label)
          const draft = drafts[orderKey] || {}

          return (
            <div key={orderKey} className="order-card">
              <div className="order-card__header">
                <div className="pill-order-id">#{orderKey?.toString().slice(-6)}</div>
                <div className="order-card__status">
                  <button
                    type="button"
                    className={`status-badge ${statusClass}`}
                    onClick={() =>
                      setOpenStatusId((prev) => (prev === orderKey ? null : orderKey))
                    }
                    aria-expanded={isOpen}
                  >
                    <span className="dot" aria-hidden />
                    {statusLabel}
                    <span className="caret" aria-hidden>
                      {isOpen ? '▴' : '▾'}
                    </span>
                  </button>
                  <div className={`status-options ${isOpen ? 'open' : ''}`}>
                    {PHASES.map((opt) => {
                      let optClass = 'status-processing'
                      if (opt.key === 'delivering') optClass = 'status-out'
                      else if (opt.key === 'delivered') optClass = 'status-delivered'
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          className={`status-pill ${optClass} ${opt.key === deliveryPhase ? 'active' : ''}`}
                          onClick={() => saveDelivery(order?._id, opt.key)}
                        >
                          {t(opt.label)}
                        </button>
                      )
                    })}
                  </div>
                </div>
              </div>

              <div className="order-card__grid">
                <div className="order-meta-left">
                  <img src={assets.parcel_icon} alt="" />
                  <div className="order-desc">
                    <p className="order-item-food">
                    {items.map((item, i) => {
                      const text = `${item?.name || "Item"} x ${item?.quantity ?? 0}`
                      return i === items.length - 1 ? text : `${text}, `
                    })}
                    </p>
                    {fullName ? (
                      <p className="order-item-name">
                        <span className="label">{t("name")}:</span> {fullName}
                      </p>
                    ) : null}
                    {(street || cityLine) ? (
                    <div className="order-item-address">
                      <p className="label">{t("addressLabel")}:</p>
                      {street ? <p>{street}</p> : null}
                      {cityLine ? <p>{cityLine}</p> : null}
                    </div>
                    ) : null}
                    {phone ? (
                    <p className="order-item-phone">
                      <span className="label">{t("phone")}:</span> {phone}
                    </p>
                  ) : null}
                </div>
                </div>

                <div className="order-meta">
                  <p>{t("itemsLabel")}: {items.length}</p>
                  <p>{t("total")}: {formatMoney(amount)}</p>
                </div>
              </div>

              {deliveryPhase !== 'delivered' && (
                <div className="delivery-box">
                    <div className="delivery-row">
                      <label>{"Driver ID"}</label>
                      <input
                        type="text"
                        value={draft.driverId || ''}
                        onChange={(e) => onChangeDraft(orderKey, 'driverId', e.target.value)}
                        placeholder="e.g. DRV-123"
                      />
                    </div>
                  <div className="delivery-actions">
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => fetchAllOrders()}
                    >
                      Refresh
                    </button>
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => saveDelivery(orderKey)}
                    >
                      Save delivery
                    </button>
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

export default Orders
