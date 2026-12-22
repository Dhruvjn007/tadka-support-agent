import { useEffect, useContext, useState } from 'react'
import './Verify.css'
import { useNavigate, useSearchParams } from 'react-router-dom'
import axios from 'axios'
import { StoreContext } from '../../context/StoreContext'

// The customer lands here after the payment page. The API asks the payment
// provider what happened; nothing in this page's address is trusted.
const Verify = () => {
  const [params] = useSearchParams()
  const orderId = params.get('orderId')
  const cancelled = params.get('cancelled') === 'true'
  const { url, setCartItems } = useContext(StoreContext)
  const navigate = useNavigate()
  const [message, setMessage] = useState('Checking your payment...')
  const [done, setDone] = useState(false)

  useEffect(() => {
    let active = true
    const verifyPayment = async () => {
      let text
      try {
        const headers = { token: localStorage.getItem('token') }
        const { data } = await axios.post(`${url}/api/order/verify`, { orderId, cancelled }, { headers })
        if (!active) return
        if (data.success) {
          setCartItems({})
          navigate('/myorders', { replace: true })
          return
        }
        text = data.status === 'cancelled'
          ? 'Payment cancelled. You have not been charged, and your cart is still saved.'
          : 'We have not received your payment yet. Check My Orders in a minute.'
      } catch (error) {
        text = error.response?.data?.message || 'We could not check your payment. Please try again from My Orders.'
      }
      if (!active) return
      setMessage(text)
      setDone(true)
    }
    verifyPayment()
    return () => { active = false }
  }, [orderId, cancelled, url, navigate, setCartItems])

  return (
    <div className="verify">
      {!done && <div className="spinner" />}
      <p className="verify-text">{message}</p>
      {done && (
        <button className="btn btn-primary" onClick={() => navigate(cancelled ? '/cart' : '/myorders')}>
          {cancelled ? 'Back to cart' : 'My orders'}
        </button>
      )}
    </div>
  )
}

export default Verify
