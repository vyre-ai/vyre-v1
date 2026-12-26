# Numbers (numbers)

Lane L3. Kind module. Version 0.1.0.

Requires: nothing.

## Capabilities (9)

- [numbers.approve](../capabilities/numbers.approve.md): A person who manages the Space makes a suggested meaning the company's
- [numbers.dismiss](../capabilities/numbers.dismiss.md): Turn down a suggested meaning (a person who manages the Space, or who suggested it)
- [numbers.get](../capabilities/numbers.get.md): What one number means: the company's rule, a suggestion waiting, your own meaning
- [numbers.list](../capabilities/numbers.list.md): Every number that has a meaning or a suggested one
- [numbers.mine](../capabilities/numbers.mine.md): Your own meaning for a number, used only for your own answers; leave sentence and rule out to drop it
- [numbers.suggest](../capabilities/numbers.suggest.md): Suggest what a number or a kind of thing (a customer) means, or a change to it. Nothing changes until a person approves
- [numbers.things](../capabilities/numbers.things.md): What the business is made of: each list is a thing, with how it connects, the kinds the company has named (a meaning that counts rows, such as a customer) and what you may do with it
- [numbers.type](../capabilities/numbers.type.md): A person types in a number that no list holds. For a name with no meaning yet, an admin's first typing makes it a company number
- [numbers.value](../capabilities/numbers.value.md): The number itself, worked out from the company's rule. When it is not known the answer says why, or asks where it lives: say that to the person, never fill in a number

## Events (5)

- [numbers.approved](../events/numbers.approved.md): A meaning is now the company's
- [numbers.dismissed](../events/numbers.dismissed.md): A suggested meaning was turned down
- [numbers.review_due](../events/numbers.review_due.md): Suggested meanings are waiting for an admin, brought up once a week
- [numbers.suggested](../events/numbers.suggested.md): A meaning was suggested for a number
- [numbers.typed](../events/numbers.typed.md): A person typed a number in
