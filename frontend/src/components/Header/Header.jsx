import './Header.css'

const Header = () => {

  return (
    <div className='header'>
      <div className="header-contents">
        <h2>What are you craving today?</h2>
        <p>
          Kathi rolls, tandoori salads, masala pasta and mithai from restaurants near you.
        </p>
        <a href="#explore-menu"><button className='buttonwl'>View Menu</button></a>
      </div>
    </div>
  )
}

export default Header
