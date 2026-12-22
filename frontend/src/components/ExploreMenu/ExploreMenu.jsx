import './ExploreMenu.css'
import { menu_list } from '../../assets/assets'

const ExploreMenu = ({
  category,
  setCategory,
  cities = [],
  restaurants = [],
  selectedCity,
  setSelectedCity,
  selectedRestaurant,
  setSelectedRestaurant,
}) => {
  const onPick = (name) => {
    setCategory((prev) => (prev === name ? 'All' : name))
  }

  const renderCityName = (c) => {
    if (c._id === "all") return "All cities";
    return c.name;
  }
  const renderRestName = (r) => {
    if (r._id === "all") return "All restaurants";
    return r.name;
  }

  return (
    <section className="explore-menu section" id="explore-menu">
      <h1 className="explore-title">Explore The Flavors</h1>
      <p className="explore-sub">Pick a city & restaurant to see the right menu.</p>

      <div className="location-row">
        <div className="select-box">
          <label htmlFor="city-select">City</label>
          <select
            id="city-select"
            value={selectedCity || ''}
            onChange={(e) => {
              setSelectedCity?.(e.target.value || null)
              setSelectedRestaurant?.(null)
            }}
          >
            {cities.map((c) => (
              <option key={c._id} value={c._id}>{renderCityName(c)}</option>
            ))}
          </select>
        </div>

        <div className="select-box">
          <label htmlFor="rest-select">Restaurant</label>
          <select
            id="rest-select"
            value={selectedRestaurant || ''}
            onChange={(e) => setSelectedRestaurant?.(e.target.value || null)}
          >
            {restaurants.map((r) => (
              <option key={r._id} value={r._id}>{renderRestName(r)}</option>
            ))}
            {!restaurants.length && <option value="">No restaurant</option>}
          </select>
        </div>
      </div>

      <div className="explore-menu-list">
        {menu_list.map((item, idx) => {
          const active = category === item.menu_name
          return (
            <button
              key={idx}
              type="button"
              className={`explore-item ${active ? 'active' : ''}`}
              onClick={() => onPick(item.menu_name)}
              title={item.menu_name}
              aria-pressed={active}
            >
              <span className="thumb-wrap">
                <img
                  src={item.menu_image}
                  alt={item.menu_name}
                  className="thumb"
                  loading="lazy"
                  decoding="async"
                />
              </span>
              <span className="item_menu">{item.menu_name}</span>
            </button>
          )
        })}
      </div>

      <hr className="explore-divider" />
    </section>
  )
}

export default ExploreMenu
