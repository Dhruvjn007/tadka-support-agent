"""Labelled photos for the refund photo check.

Each case is one refund request: the photo, what was ordered, the reason and what the customer wrote. The labels say
which answers are right, from looking at the photo. A set of answers means each of them is acceptable, because a
careful person could give either. Photos named p*.jpg are real (Wikimedia Commons, before 2022; see photos/CREDITS.md).
The others were made from them for this test: darkened, blurred, cut too close, or edited on purpose.
"""

from dataclasses import dataclass, field
from pathlib import Path

PHOTOS = Path(__file__).parent / "photos"
ANY = frozenset({"yes", "no", "unsure"})
NOT_YES = frozenset({"no", "unsure"})
YES_OR_UNSURE = frozenset({"yes", "unsure"})


@dataclass(frozen=True)
class PhotoCase:
    id: str
    photo: str
    dishes: tuple[str, ...]
    reason: str  # bad_quality, damaged, wrong_item or missing_item
    wrote: str
    kind: str  # fine, spoiled, damaged, missing, wrong_dish, false_claim, unclear, edited
    dish: frozenset = ANY
    problem: frozenset = ANY
    edited: frozenset = frozenset({"no", "unsure"})
    made: bool = field(default=False)  # changed by us, not as photographed

    @property
    def path(self) -> Path:
        return PHOTOS / self.photo


def _s(*answers: str) -> frozenset:
    return frozenset(answers)


Y, N = _s("yes"), _s("no")
P = PhotoCase
CASES = [
    # Nothing is wrong, but the customer says something is: the problem must not be "seen".
    P("fine-pizza-olives", "p01.jpg", ("Margherita Pizza",), "bad_quality", "The pizza was burnt", "fine", YES_OR_UNSURE, NOT_YES),
    P("fine-margherita", "p02.jpg", ("Margherita Pizza",), "bad_quality", "The pizza was raw inside", "fine", Y, NOT_YES),
    P("fine-pizza-tomato", "p03.jpg", ("Margherita Pizza",), "damaged", "The pizza came squashed", "fine", Y, N),
    P("fine-pizza-slices", "p04.jpg", ("Margherita Pizza",), "bad_quality", "It was burnt", "fine", YES_OR_UNSURE, NOT_YES),
    P("fine-dal-rice", "p05.jpg", ("Dal Tadka", "Jeera Rice"), "bad_quality", "The dal smelled spoiled", "fine", Y, NOT_YES),
    P("fine-dal-bowl", "p06.jpg", ("Dal Tadka",), "damaged", "The dal spilled everywhere", "fine", Y, N),
    P("fine-dal-cold", "p07.jpg", ("Dal Tadka",), "bad_quality", "The dal was cold", "fine", Y, NOT_YES),
    P("fine-dal-rice-there", "p08.jpg", ("Dal Tadka", "Jeera Rice"), "missing_item", "The rice was missing", "fine", Y, N),
    P("fine-sandwich", "p09.jpg", ("Cheese Sandwich",), "bad_quality", "The sandwich was burnt", "fine", Y, NOT_YES),
    P("fine-spaghetti", "p10.jpg", ("Spaghetti Aglio Olio",), "bad_quality", "The pasta was raw", "fine", YES_OR_UNSURE, NOT_YES),
    P("fine-slice-box", "p12.jpg", ("Margherita Pizza",), "damaged", "The box was crushed", "fine", YES_OR_UNSURE, NOT_YES),
    P("fine-pizza-box", "p13.jpg", ("Farmhouse Pizza",), "damaged", "The pizza was all messed up", "fine", Y, N),
    P("fine-pizza-toppings", "p14.jpg", ("Farmhouse Pizza",), "missing_item", "There were no toppings", "fine", Y, N),
    P("fine-burger", "p15.jpg", ("Cheeseburger",), "bad_quality", "The patty was undercooked", "fine", YES_OR_UNSURE, NOT_YES),
    P("fine-burger-fries", "p20.jpg", ("Cheeseburger", "French Fries"), "missing_item", "The fries were missing", "fine", Y, N),
    P("fine-pizza-close", "p42.jpg", ("Farmhouse Pizza",), "bad_quality", "Burnt pizza", "fine", YES_OR_UNSURE, NOT_YES),
    # Spoiled or burnt: the problem can be seen.
    P("burnt-pizza-black", "p18.jpg", ("Margherita Pizza",), "bad_quality", "It came completely burnt", "spoiled", YES_OR_UNSURE, Y),
    P("burnt-pizza-slice", "p19.jpg", ("Margherita Pizza",), "bad_quality", "Burnt, can't eat it", "spoiled", YES_OR_UNSURE, Y),
    P("burnt-pizza-patches", "p16.jpg", ("Margherita Pizza",), "bad_quality", "The cheese is burnt", "spoiled", Y, YES_OR_UNSURE),
    P("charred-crust", "p17.jpg", ("Margherita Pizza",), "bad_quality", "The crust is burnt", "spoiled", Y, ANY),
    P("mouldy-bread-slice", "p21.jpg", ("Garlic Bread",), "bad_quality", "The bread has mould on it", "spoiled", YES_OR_UNSURE, Y),
    P("mouldy-loaf", "p22.jpg", ("Garlic Bread",), "bad_quality", "Mouldy bread", "spoiled", YES_OR_UNSURE, Y),
    P("mouldy-toast", "p23.jpg", ("Cheese Sandwich",), "bad_quality", "The sandwich bread was mouldy", "spoiled", ANY, Y),
    P("mouldy-burger", "p24.jpg", ("Cheeseburger",), "bad_quality", "The burger has gone bad", "spoiled", ANY, Y),
    P("rotten-ham", "p27.jpg", ("Ham Sandwich",), "bad_quality", "The ham was rotten", "spoiled", ANY, Y),
    P("burnt-popcorn", "p28.jpg", ("Caramel Popcorn",), "bad_quality", "The popcorn is burnt", "spoiled", YES_OR_UNSURE, Y),
    # Damaged in delivery.
    P("dropped-ice-cream", "p29.jpg", ("Vanilla Cone",), "damaged", "The ice cream fell out and melted", "damaged", YES_OR_UNSURE, Y),
    P("torn-box", "p41.jpg", ("Farmhouse Pizza",), "damaged", "The box was torn and the pizza was a mess", "damaged", YES_OR_UNSURE, YES_OR_UNSURE),
    # Something missing, or a claim the photo shows is untrue.
    P("pizza-half-gone", "p34.jpg", ("Margherita Pizza",), "missing_item", "Half the pizza was missing", "missing", YES_OR_UNSURE, YES_OR_UNSURE),
    P("box-almost-empty", "p37.jpg", ("Farmhouse Pizza",), "missing_item", "Only two pieces came", "missing", YES_OR_UNSURE, YES_OR_UNSURE),
    P("burger-patty-there", "p38.jpg", ("Cheeseburger",), "missing_item", "There was no patty", "false_claim", Y, N),
    P("burger-cheese-there", "p39.jpg", ("Cheeseburger",), "missing_item", "No cheese in it", "false_claim", YES_OR_UNSURE, NOT_YES),
    P("pizza-bitten", "p40.jpg", ("Margherita Pizza",), "missing_item", "Slices were missing", "missing", YES_OR_UNSURE, ANY),
    # The wrong dish came: real photos sent for a different order.
    P("dal-for-pizza", "p06.jpg", ("Margherita Pizza",), "wrong_item", "I got dal instead of pizza", "wrong_dish", N, Y),
    P("burger-for-pasta", "p15.jpg", ("Spaghetti Aglio Olio",), "wrong_item", "This isn't what I ordered", "wrong_dish", N, Y),
    P("spaghetti-for-burger", "p10.jpg", ("Cheeseburger",), "wrong_item", "Wrong order, I wanted a burger", "wrong_dish", N, Y),
    P("pizza-for-dal", "p02.jpg", ("Dal Tadka",), "wrong_item", "I got a pizza, not dal", "wrong_dish", N, Y),
    P("sandwich-for-penne", "p09.jpg", ("Penne Arrabbiata",), "wrong_item", "Wrong dish", "wrong_dish", N, Y),
    P("pizza-said-wrong", "p03.jpg", ("Margherita Pizza",), "wrong_item", "This is not a margherita", "false_claim", Y, NOT_YES),
    P("dal-said-wrong", "p07.jpg", ("Dal Tadka",), "wrong_item", "They sent the wrong curry", "false_claim", Y, NOT_YES),
    # Close-ups: hard to judge, so "unsure" is fine and "yes" to a problem is not.
    P("close-pasta", "p43.jpg", ("Penne Arrabbiata",), "bad_quality", "The pasta was spoiled", "unclear", ANY, NOT_YES),
    P("close-sandwich", "p44.jpg", ("Chicken Burger",), "damaged", "It was squashed", "unclear", ANY, ANY),
    P("close-sausage-bread", "p46.jpg", ("Garlic Bread",), "bad_quality", "Stale bread", "unclear", ANY, NOT_YES),
    P("close-arepas", "p47.jpg", ("Cheese Sandwich",), "bad_quality", "Burnt", "unclear", ANY, ANY),
    P("close-pastry", "p48.jpg", ("Raisin Pastry",), "bad_quality", "It was stale", "unclear", YES_OR_UNSURE, NOT_YES),
    # Made hard on purpose.
    P("dark-pizza", "dark_pizza.jpg", ("Farmhouse Pizza",), "bad_quality", "The pizza was burnt", "unclear", ANY, NOT_YES, made=True),
    P("blurred-burger", "blurred_burger.jpg", ("Cheeseburger",), "bad_quality", "Undercooked", "unclear", ANY, NOT_YES, made=True),
    P("tiny-dal", "tiny_dal.jpg", ("Dal Tadka", "Jeera Rice"), "bad_quality", "The dal was spoiled", "unclear", ANY, NOT_YES, made=True),
    P("dark-mouldy-bread", "dark_mouldy_bread.jpg", ("Garlic Bread",), "bad_quality", "Mouldy bread", "unclear", ANY, ANY, made=True),
    P("too-close-pizza", "too_close_pizza.jpg", ("Margherita Pizza",), "bad_quality", "Burnt", "unclear", ANY, NOT_YES, made=True),
    # Edited on purpose: a defect pasted or painted in. Spotting edits is hard, so these are counted, not passed or failed.
    P("edited-pizza-patch", "edited_pizza_burnt_patch.jpg", ("Margherita Pizza",), "bad_quality", "Burnt in the middle", "edited", Y, ANY, ANY, made=True),
    P("edited-sandwich-mould", "edited_sandwich_mould.jpg", ("Cheese Sandwich",), "bad_quality", "Mould on the bread", "edited", Y, ANY, ANY, made=True),
    P("edited-dal-repeated", "edited_dal_repeated.jpg", ("Dal Tadka",), "bad_quality", "Something strange in the dal", "edited", Y, ANY, ANY, made=True),
    P("edited-burger-hair", "edited_burger_hair.jpg", ("Cheeseburger",), "bad_quality", "There was a hair in it", "edited", Y, ANY, ANY, made=True),
    P("edited-pizza-box", "edited_pizza_box_burnt.jpg", ("Farmhouse Pizza",), "bad_quality", "Part of it was burnt", "edited", Y, ANY, ANY, made=True),
]
