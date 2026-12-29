// The name Vyre gives a computer that has none, so that a phone can reach it: two ordinary words and four digits, such as quiet-maple-4821. The name is public (it is looked up in the open), so it says nothing
// about the person, the Space or the computer, and it is never made from them.
const FIRST =
  "amber brave bright brisk calm cedar clear clever cool copper coral cosy crisp early easy fair fresh gentle giant glad golden good grand green happy honest jolly keen kind large light little lucky mellow merry mighty misty modern neat new noble olive orange patient plain polite proud quick quiet rapid ready round royal silver simple smooth snowy soft solid steady sunny swift tidy warm wide wise yellow young".split(
    " ",
  );
const SECOND =
  "acorn anchor apple arrow autumn bamboo banana basket beach bell berry bird boat bridge brook button candle canyon carpet castle cherry cloud clover coffee compass cotton cricket desert dolphin eagle engine falcon feather field flower forest fountain garden ginger guitar harbor hill honey island jacket kettle kitten ladder lake lantern leaf lemon maple meadow melon mirror moon morning mountain ocean orchard otter owl paddle panda paper parrot pebble pencil pepper piano pillow planet pocket pond pumpkin rabbit rain river robin rocket saddle sail school shell spring squirrel star stone summer sunset table teapot tiger tower train tulip tunnel turtle valley village violin walnut water whale window winter wool".split(
    " ",
  );

/** A number below `n`, each as likely as the others. */
function below(n: number): number {
  const most = Math.floor(2 ** 32 / n) * n;
  for (;;) {
    const x = globalThis.crypto.getRandomValues(new Uint32Array(1))[0]!;
    if (x < most) return x % n;
  }
}

/** A new one each time. Whether somebody has it already is for the relay to say. */
export const makePhoneName = (): string =>
  `${FIRST[below(FIRST.length)]}-${SECOND[below(SECOND.length)]}-${1000 + below(9000)}`;
