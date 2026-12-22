import { useContext, useEffect, useState } from 'react'
import './DemoPayment.css'
import { useSearchParams } from 'react-router-dom'
import axios from 'axios'
import { StoreContext } from '../../context/StoreContext'
import { formatPrice } from '../../utils/money'

// Stands in for a real provider's payment page.
const DemoPayment = () => {
  const [params] = useSearchParams()
  const { url } = useContext(StoreContext)
  const endpoint = `${url}/api/fake-payment/${params.get('session')}`
  const [payment, setPayment] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    axios.get(endpoint)
      .then((res) => setPayment(res.data.data))
      .catch(() => setError('This payment could not be found.'))
  }, [endpoint])

  const finish = async (action) => {
    setBusy(true)
    try {
      const res = await axios.post(endpoint, { action })
      window.location.href = res.data.redirectUrl
    } catch {
      setError('Something went wrong. Please try again.')
      setBusy(false)
    }
  }

  return (
    <div className="demo-payment">
      <div className="demo-payment-card card">
        <h2>Demo payment</h2>
        <p>No real money is charged and no card details are needed.</p>
        {payment && <p className="demo-payment-amount">{formatPrice(payment.amount)}</p>}
        {payment?.status === 'open' && (
          <div className="demo-payment-actions">
            <button className="btn btn-primary" disabled={busy} onClick={() => finish('pay')}>Pay now</button>
            <button className="btn btn-ghost" disabled={busy} onClick={() => finish('cancel')}>Cancel payment</button>
          </div>
        )}
        {payment && payment.status !== 'open' && <p>This payment is already {payment.status}.</p>}
        {error && <p role="alert">{error}</p>}
      </div>
    </div>
  )
}

export default DemoPayment
