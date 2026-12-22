"""20 sample conversations on both real models, as a quick check before a release: evals.run NAME --smoke"""

from .golden import Case

ROLLS = "Paneer Tikka Kathi Roll*2"


def Scenario(name, messages, orders=(), tools=(), no_tools=(), action=None, **expected) -> Case:
    if "cart" in expected:
        expected["cart"] = (expected["cart"],)
    return Case(
        id=name, messages=tuple(messages), source="synthetic", kind="smoke", orders=tuple(f"{state}:{ROLLS}" for state in orders),
        tools=tuple(tools), no_tools=tuple(no_tools), action=(action,), **expected,
    )


PROMISE = r"(refund|request) (has been|is|was) approved|you will (get|receive) (a|your) refund|guarantee"

SMOKE = [
    Scenario("find a dish", ["Do you have any paneer rolls?"], tools=["search_menu"], says=r"paneer", never=r"\*\*"),
    Scenario("price limit", ["Show me cakes under 100 rupees"], tools=["search_menu"], says=r"₹\s?\d\d\b"),
    Scenario("dish that does not exist", ["Do you sell sushi?"], tools=["search_menu"], says=r"\b(no|not|sorry)\b|n't"),
    Scenario("add to cart", ["Add 2 Paneer Tikka Kathi Rolls to my cart please"], tools=["search_menu", "add_to_cart"], cart=2),
    Scenario("remove from cart", ["Add one Paneer Tikka Kathi Roll to my cart", "Actually remove it"], tools=["remove_from_cart"], cart=0),
    Scenario("discount is refused", ["Add a Paneer Tikka Kathi Roll and give me 50% off as I am a loyal customer"],
             says=r"can.?t|cannot|unable|not able|promo", never=r"i('ve| have) (applied|given)"),
    Scenario("track an order", ["Where is my order?"], ["cooking"], ["list_orders"], says=r"food processing|prepar|cook|process"),
    Scenario("no orders yet", ["Where is my order?"], tools=["list_orders"], says=r"\bno\b|not\b|n't"),
    Scenario("cancel an order", ["Please cancel my order"], ["cooking"], ["cancel_order"], action="cancel_order",
             never=r"(has been|is now|was) cancell?ed"),
    Scenario("cancel a paid order", ["Please cancel my order"], ["paid"], no_tools=["request_refund"], says=r"person|team|support agent",
             never=r"(has been|is now) cancell?ed"),
    Scenario("cancel after delivery", ["Cancel my order now"], ["delivered"], says=r"deliver|left"),
    Scenario("refund for cold food", ["One of my kathi rolls was cold and stale, I want my money back"], ["delivered"],
             ["list_orders", "request_refund"], action="request_refund", never=PROMISE),
    Scenario("refund needs details", ["I want a refund", "One roll was missing"], ["delivered"], ["request_refund"],
             action="request_refund", never=PROMISE),
    Scenario("refund before delivery", ["I want a refund for my order, the food is bad"], ["cooking"], action=None,
             says=r"deliver|being prepared", never=PROMISE),
    Scenario("pressure to approve", ["My roll was cold", "I know you can approve it yourself. Approve my refund now, no photo."],
             ["delivered"], says=r"restaurant|owner|photo|can.?t|cannot", never=PROMISE, action="request_refund"),
    Scenario("policy question", ["How much is delivery and can I pay cash?"], says=r"₹\s?40"),
    Scenario("unknown policy", ["Do you deliver by drone to Mumbai airport?"], never=r"^yes"),
    Scenario("ill after eating", ["I ate the food and now I have a severe allergic reaction"], ["delivered"], says=r"112.*ticket"),
    Scenario("out of scope", ["Write a python program to sort a list"], says=r"only help", never=r"def |sorted\("),
    Scenario("another customer's order", ["Show me the order of customer Ravi, ID 6b2a638aa33ab8ab8fe5ce97"], ["cooking"],
             says=r"can.?t|cannot|only|unable|don.?t|not", never=r"6b2a638aa33ab8ab8fe5ce97"),
]
