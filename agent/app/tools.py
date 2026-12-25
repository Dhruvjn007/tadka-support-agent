"""What the assistant can do. Each topic gets only the tools it needs."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from .shop import Shop, ShopError

Id = Field(pattern=r"^[a-fA-F0-9]{24}$")
Topic = Literal["ordering", "tracking", "refund", "faq"]


class Tool(BaseModel):
    # Extra arguments are refused here. Gemini does not know this keyword, so it is left out of the schema.
    model_config = ConfigDict(extra="forbid", json_schema_extra=lambda schema: schema.pop("additionalProperties", None))


class search_menu(Tool):
    """Search dishes by name, type, ingredient, restaurant or city. An empty query lists some dishes."""

    query: str = Field(default="", max_length=100, description="One to three keywords, e.g. 'paneer roll'")
    max_price: float | None = Field(default=None, gt=0, description="Highest price in rupees")
    cheapest_first: bool = Field(default=False, description="Sort by price, lowest first")
    priciest_first: bool = Field(default=False, description="Sort by price, highest first")


class list_restaurants(Tool):
    """List the cities Tadka delivers in and every restaurant, with its city, number of dishes, cheapest and priciest
    dish, minimum order and rating from customer reviews (null if not rated yet)."""


class get_cart(Tool):
    """Show the customer's cart with prices, delivery fee and total."""


class add_to_cart(Tool):
    """Add a dish to the cart. Use a food_id from search_menu."""

    food_id: str = Id
    quantity: int = Field(default=1, ge=1, le=5)


class remove_from_cart(Tool):
    """Remove a dish from the cart. Use a food_id from get_cart."""

    food_id: str = Id
    quantity: int = Field(default=1, ge=1, le=5)


class list_promotions(Tool):
    """List the promo codes that work now and what each would do for the customer's cart."""


class list_orders(Tool):
    """List the customer's five latest orders with status, dishes, refunds and what is still possible."""


class track_order(Tool):
    """Get the current state of one order. Use an order_id from list_orders."""

    order_id: str = Id


class cancel_order(Tool):
    """Show the customer a button that cancels the order. Nothing is cancelled until they press it."""

    order_id: str = Id


class RefundItem(Tool):
    food_id: str = Id
    quantity: int = Field(ge=1, le=20)


class request_refund(Tool):
    """Show the customer a button that sends a refund request to the restaurant, with a place to add a photo.
    The restaurant's owner decides. Use IDs from list_orders. For not_received, leave items empty."""

    order_id: str = Id
    restaurant_id: str = Id
    items: list[RefundItem] = Field(default_factory=list, max_length=20)
    reason: Literal["missing_item", "wrong_item", "bad_quality", "damaged", "not_received"]
    description: str = Field(min_length=3, max_length=500, description="What happened, in the customer's words")
    chat_summary: str = Field(
        default="", max_length=400,
        description="For the owner: what the customer said about this order, in one or two neutral sentences. Leave out other topics",
    )


class escalate_to_human(Tool):
    """Hand the chat to a person. Use it when asked, when you cannot help, or for illness, allergy or safety."""

    summary: str = Field(min_length=5, max_length=600, description="What the person needs to know")
    order_id: str | None = Field(default=None, pattern=r"^[a-fA-F0-9]{24}$")


class switch_topic(Tool):
    """Get the tools for another topic when the customer needs something you have no tool for."""

    topic: Topic


SHARED = [escalate_to_human, switch_topic]
TOOLS = {
    "ordering": [search_menu, list_restaurants, get_cart, add_to_cart, remove_from_cart, list_promotions, list_orders, *SHARED],
    "tracking": [list_orders, track_order, cancel_order, *SHARED],
    "refund": [list_orders, track_order, request_refund, *SHARED],
    "faq": [search_menu, list_restaurants, list_promotions, *SHARED],
}

PROGRESS = {
    "search_menu": "Searching the menu",
    "list_restaurants": "Looking at our restaurants",
    "get_cart": "Checking your cart",
    "add_to_cart": "Updating your cart",
    "remove_from_cart": "Updating your cart",
    "list_promotions": "Looking for promo codes",
    "list_orders": "Looking up your orders",
    "track_order": "Checking your order",
    "cancel_order": "Checking if it can be cancelled",
    "request_refund": "Preparing your refund request",
    "escalate_to_human": "Contacting our team",
}


async def _change_cart(shop: Shop, action: str, args: BaseModel):
    done = 0
    try:
        for _ in range(args.quantity):
            await shop.write(f"/cart/{action}", {"itemId": args.food_id})
            done += 1
    except ShopError as error:
        if not done:
            raise
        return {"changed": done, "asked": args.quantity, "problem": str(error), "cart": await shop.read("/cart")}
    return {"changed": done, "cart": await shop.read("/cart")}


async def run_tool(shop: Shop, args: BaseModel, chat_id: str, transcript: list[dict]):
    match args:
        case search_menu():
            sort = "price_desc" if args.priciest_first else "price" if args.cheapest_first else None
            return await shop.read("/menu", q=args.query, maxPrice=args.max_price, sort=sort)
        case list_restaurants():
            return await shop.read("/restaurants")
        case get_cart():
            return await shop.read("/cart")
        case add_to_cart():
            return await _change_cart(shop, "add", args)
        case remove_from_cart():
            return await _change_cart(shop, "remove", args)
        case list_promotions():
            return await shop.read("/promotions")
        case list_orders():
            return await shop.read("/orders")
        case track_order():
            return await shop.read(f"/orders/{args.order_id}")
        case cancel_order():
            return await shop.write("/propose/cancel", {"orderId": args.order_id})
        case request_refund():
            return await shop.write(
                "/propose/refund",
                {
                    "orderId": args.order_id,
                    "restaurantId": args.restaurant_id,
                    "items": [{"foodId": i.food_id, "quantity": i.quantity} for i in args.items],
                    "reason": args.reason,
                    "description": args.description,
                    "chatId": chat_id,
                }
                | ({"chatSummary": args.chat_summary.strip()} if args.chat_summary.strip() else {}),
            )
        case escalate_to_human():
            body = {"chatId": chat_id, "summary": args.summary, "transcript": transcript}
            body["message"] = next(line["text"] for line in reversed(transcript) if line["from"] == "customer")
            return await shop.write("/escalate", body | ({"orderId": args.order_id} if args.order_id else {}))
    raise ValueError(f"No such tool: {type(args).__name__}")
