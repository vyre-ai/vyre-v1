// Which addresses any server may reach on someone's say-so (lib/net-guard.ts refusalOf), one function for the filling proxy, the pass-through proxy and the fetches that must not be pointed inward. A literal is read
// into words once; the IPv4 address it stands for is checked as well; one that cannot be read is refused. A table of spellings.
import test from "node:test";
import assert from "node:assert/strict";
import { innerV4, refusalOf } from "../net-guard.ts";
import type { Cidr } from "../net-guard.ts";

const OWN: Cidr[] = [
  { address: "192.0.2.77", prefix: 32, family: 4 },
  { address: "172.17.0.0", prefix: 16, family: 4 },
  { address: "fd12:3456::", prefix: 32, family: 6 },
];

const NEVER_FORMS = [
  // loopback, every spelling
  "127.0.0.1",
  "127.255.255.254",
  "::1",
  "::ffff:127.0.0.1",
  "::ffff:7f00:1",
  "::ffff:7f00:0001",
  "0:0:0:0:0:ffff:7f00:1",
  "0000:0000:0000:0000:0000:ffff:7f00:0001",
  "::7f00:1",
  "64:ff9b::7f00:1",
  "::ffff:0:7f00:1",
  "::ffff:0:a9fe:a9fe",
  "64:ff9b::127.0.0.1",
  "2002:7f00:1::",
  "2002:7f00:0001::1",
  // cloud metadata
  "169.254.169.254",
  "::ffff:169.254.169.254",
  "::ffff:a9fe:a9fe",
  "0:0:0:0:0:ffff:a9fe:a9fe",
  "64:ff9b::a9fe:a9fe",
  "2002:a9fe:a9fe::",
  "fd00:ec2::254",
  "fe80::1",
  // unspecified, multicast, broadcast, reserved
  "0.0.0.0",
  "::",
  "::ffff:0.0.0.0",
  "224.0.0.1",
  "255.255.255.255",
  "ff02::1",
  "240.0.0.1",
  // carrier-grade NAT and the like
  "100.64.0.1",
  "::ffff:100.64.0.1",
  "198.18.0.1",
  "192.0.0.8",
  "2001:0:4136:e378:8000:63bf:3fff:fdd2",
  // this machine and Docker's networks
  "192.0.2.77",
  "::ffff:192.0.2.77",
  "::ffff:c000:24d",
  "172.17.0.5",
  "::ffff:172.17.0.5",
  "64:ff9b::172.17.0.5",
  "2002:ac11:5::",
  "fd12:3456::1",
];
const NOT_AN_ADDRESS = [
  "2130706433",
  "0x7f000001",
  "017700000001",
  "127.1",
  "127.0.1",
  "1.2.3",
  "::1%lo",
  "fe80::1%eth0",
  "[::1]",
  "::g",
  "localhost",
  "",
];
const REACHABLE_LAN = ["10.1.2.3", "192.168.1.9", "172.20.0.4", "::ffff:10.1.2.3", "fd00::5", "fc00::1"];
const PUBLIC = ["93.184.216.34", "8.8.8.8", "2606:4700:4700::1111", "::ffff:8.8.8.8", "2002:808:808::"];

test("every spelling of an address that must never be reached is refused, whatever the rule", () => {
  for (const ip of NEVER_FORMS) {
    assert.notEqual(refusalOf(ip, OWN, { allowLan: true }), null, `pass-through: ${ip}`);
    assert.notEqual(refusalOf(ip, OWN), null, `list and public: ${ip}`);
  }
});

test("a string that is not a canonical address is refused: integers, octal, hex, short forms, zones", () => {
  for (const ip of NOT_AN_ADDRESS) assert.equal(refusalOf(ip, OWN, { allowLan: true }), "private_address", ip);
});

test("the local network is reached only where the rule says so, and a public address always is", () => {
  for (const ip of REACHABLE_LAN) {
    assert.equal(refusalOf(ip, OWN, { allowLan: true }), null, `pass-through reaches ${ip}`);
    assert.notEqual(refusalOf(ip, OWN), null, `the list rule does not reach ${ip}`);
  }
  for (const ip of PUBLIC) {
    assert.equal(refusalOf(ip, OWN, { allowLan: true }), null, ip);
    assert.equal(refusalOf(ip, OWN), null, ip);
  }
});

test("a NAT64 address for a public host is the public host's: reached when the inner address is", () => {
  assert.equal(refusalOf("64:ff9b::808:808", OWN, { allowLan: true }), null);
  assert.equal(refusalOf("64:ff9b::808:808", OWN), null);
  assert.equal(
    refusalOf("64:ff9b::a00:1", OWN, { allowLan: true }),
    null,
    "a NAT64 address for 10.0.0.1 is the local network: open with the flag",
  );
  assert.notEqual(refusalOf("64:ff9b::a00:1", OWN), null);
});

test("an IPv6 literal gives the IPv4 addresses it stands for", () => {
  assert.deepEqual(innerV4("::ffff:7f00:1"), ["127.0.0.1"]);
  assert.deepEqual(innerV4("0:0:0:0:0:ffff:a9fe:a9fe"), ["169.254.169.254"]);
  assert.deepEqual(innerV4("64:ff9b::808:808"), ["8.8.8.8"]);
  assert.deepEqual(innerV4("2002:c000:204::"), ["192.0.2.4"]);
  assert.deepEqual(innerV4("2606:4700:4700::1111"), []);
});
