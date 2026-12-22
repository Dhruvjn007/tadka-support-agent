import { useEffect, useContext, useState } from 'react'
import './Verify.css'
import { useNavigate, useSearchParams } from 'react-router-dom'
import axios from 'axios'
import { StoreContext } from '../../context/StoreContext'

const Verify = () => {
  const [params] = useSearchParams()
  const success = params.get('success')
  const orderId = params.get('orderId')
  const { url, setCartItems } = useContext(StoreContext)
  const navigate = useNavigate()
  const [message, setMessage] = useState('Verifying payment...')

  useEffect(() => {
    const verifyPayment = async () => {
      try {
        const res = await axios.post(`${url}/api/order/verify`, { success, orderId })
        if (res.data?.success) {
          setCartItems?.({})
          setMessage('Payment successful, redirecting...')
          navigate('/myorders')
        } else {
          setMessage('Payment failed, going home.')
          navigate('/')
        }
      } catch {
        setMessage('Error verifying, going home.')
        navigate('/')
      }
    }
    verifyPayment()
  }, [success, orderId, url, navigate, setCartItems])

  return (
    <div className="verify">
      <div className="spinner" />
      <p className="verify-text">{message}</p>
    </div>
  )
}

export default Verify
