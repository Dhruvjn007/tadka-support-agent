import { Link } from 'react-router-dom'
import './Footer.css'
import { assets } from '../../assets/assets'

const Footer = () => (
  <footer className="footer footer--dark" id="footer">
    <div className="footer-content">
      <div className="footer-col">
        <img className="footer-logo" src={assets.logo} alt="Tadka" />
        <p className="footer-note">A portfolio project. Restaurants, orders and payments are not real.</p>
      </div>

      <div className="footer-col">
        <h3 className="footer-title">Order</h3>
        <ul className="footer-list">
          <li><Link to="/#explore-menu">Menu</Link></li>
          <li><Link to="/cart">Cart</Link></li>
        </ul>
      </div>

      <div className="footer-col">
        <h3 className="footer-title">Help</h3>
        <ul className="footer-list">
          <li><Link to="/myorders">My orders and support</Link></li>
        </ul>
      </div>
    </div>

    <hr className="footer-divider" />
    <p className="footer-copy">
      Based on <a href="https://github.com/TNTDanh/Software_Hangry" target="_blank" rel="noopener noreferrer">Software_Hangry</a> (MIT licence).
    </p>
  </footer>
)

export default Footer
