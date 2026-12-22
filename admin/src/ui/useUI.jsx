import { createContext, useContext, useEffect, useMemo, useState } from "react";

const STORAGE_KEY = "admin_ui";

const labels = {
    adminPortal: "Admin Portal",
    menu: "Menu",
    addItem: "Add Item",
    orders: "Orders",
    dashboard: "Dashboard",
    refunds: "Refunds",
    revenue: "Revenue",
    totalRevenue: "Total revenue",
    totalOrders: "Total orders",
    avgOrderValue: "Avg order value",
    dateRange: "Date range",
    last7d: "Last 7d",
    last30d: "Last 30d",
    last90d: "Last 90d",
    customRange: "Custom",
    perRestaurant: "By restaurant",
    noData: "No data",
    adminView: "Admin View",
    logout: "Logout",
    confirmLogout: "Are you sure you want to logout?",
    loggedOut: "Logged out",
    toggleTheme: "Toggle light/dark",
    allFoods: "All foods",
    image: "Image",
    name: "Name",
    category: "Category",
    price: "Price",
    action: "Action",
    allRestaurants: "All restaurants",
    remove: "Remove",
    loading: "Loading...",
    noPermission: "This account cannot access admin/owner area",
    loginSuccess: "Login success",
    loginFailed: "Login failed",
    loginAgain: "Login again",
    orderPage: "Order page",
    itemsLabel: "Items",
    phone: "Phone",
    addressLabel: "Address",
    statusUpdated: "Status updated",
    restaurantFilter: "Restaurant",
    addPage: "Add item",
    uploadImage: "Upload image",
    restaurant: "Restaurant",
    productName: "Dish name",
    description: "Description",
    addButton: "Add",
    total: "Total",
    statusFoodProcessing: "Food Processing",
    statusOutForDelivery: "Out For Delivery",
    statusDelivered: "Delivered",
  };

const UIContext = createContext(null);

const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", trailingZeroDisplay: "stripIfInteger" });

const loadUI = () => {
  try {
    return { theme: JSON.parse(localStorage.getItem(STORAGE_KEY))?.theme || "dark" };
  } catch {
    return { theme: "dark" };
  }
};

export const UIProvider = ({ children }) => {
  const [{ theme }, setUI] = useState(loadUI);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  const toggleTheme = () =>
    setUI((prev) => {
      const next = prev.theme === "dark" ? "light" : "dark";
      const data = { ...prev, theme: next };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      return data;
    });

  const t = (key) => labels[key] || key;

  const formatMoney = (value) => rupees.format(Number(value) || 0);

  const value = useMemo(
    () => ({ theme, toggleTheme, t, formatMoney }),
    [theme]
  );

  return <UIContext.Provider value={value}>{children}</UIContext.Provider>;
};

const useUI = () => {
  const ctx = useContext(UIContext);
  if (!ctx) throw new Error("useUI must be used inside UIProvider");
  return ctx;
};

export default useUI;
