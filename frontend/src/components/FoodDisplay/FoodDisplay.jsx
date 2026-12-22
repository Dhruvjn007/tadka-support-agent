import { useContext, useMemo } from 'react'
import './FoodDisplay.css'
import { StoreContext } from '../../context/StoreContext'
import FoodItem from '../FoodItem/FoodItem'

const FoodDisplay = ({ category }) => {
  const { visibleFoods, restaurants } = useContext(StoreContext)


  const items = useMemo(
    () => visibleFoods.filter(i => category === 'All' || i.category === category),
    [visibleFoods, category]
  )

  const getRestaurant = (id) => restaurants.find(r => r._id === id)

  return (
    <section className="food-display section" id="food-display">
      <h2 className="food-display-title">Top Dishes You Might Like</h2>

      {items.length === 0 && (
        <p className="no-items">No items available.</p>
      )}

      <div className="food-display-list">
        {items.map((item) => {
          const restaurant = getRestaurant(item.restaurantId);
          return (
            <div className="food-card" key={item._id}>
              <FoodItem
                id={item._id}
                name={item.name}
                description={item.description}
                price={item.price}
                image={item.image}
                restaurantName={restaurant?.name}
                restaurantAddress={restaurant?.address}
                eta="25-35 min"
              />
            </div>
          )
        })}
      </div>
    </section>
  )
}

export default FoodDisplay
