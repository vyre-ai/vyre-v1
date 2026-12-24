# Huddles (huddles)

Lane L5. Kind module. Version 0.1.0.

Requires: nothing.

## Capabilities (16)

- [huddles.beat](../capabilities/huddles.beat.md): Your page saying you are still in this huddle, every 20 seconds. When it stops for a minute you are taken out
- [huddles.bring](../capabilities/huddles.bring.md): Bring a person or agent into this chat's huddle (opened if none), or a guest by email, phone or link (a guest is a send).
- [huddles.get](../capabilities/huddles.get.md): Who is in this chat's huddle, and who is speaking.
- [huddles.guest_act](../capabilities/huddles.guest_act.md): Public, by a guest link: join the room, pass an offer or a candidate to another person, mute, leave, or ask again for the relay credentials. A guest never reads or writes anything else
- [huddles.guest_view](../capabilities/huddles.guest_view.md): Public, by a guest link: who the guest is in the room and the room, so the guest page can start. Any link that is not good gets the one refusal
- [huddles.heard](../capabilities/huddles.heard.md): Post one sentence said aloud in the huddle, as your own message, to whoever you spoke to.
- [huddles.ice](../capabilities/huddles.ice.md): The Space's own relay for your devices in this huddle: servers, a short-lived user name and password, and how long they last. Ask again before they run out. Empty when this Space has no relay to give
- [huddles.leave](../capabilities/huddles.leave.md): Leave this chat's huddle.
- [huddles.mute](../capabilities/huddles.mute.md): Mute or unmute yourself in the huddle.
- [huddles.read_reply](../capabilities/huddles.read_reply.md): Read an agent's written reply aloud in the huddle, once.
- [huddles.relay_check](../capabilities/huddles.relay_check.md): System: is this person still in this huddle? The Space's relay asks it at each request a device makes, so a credential stops when its owner leaves, a link is replaced or the huddle ends
- [huddles.relay_secret](../capabilities/huddles.relay_secret.md): System: the secret the relay's credentials are made under, kept sealed in the Space; made the first time. Only the server asks
- [huddles.say](../capabilities/huddles.say.md): Say this aloud in the huddle you are in.
- [huddles.signal](../capabilities/huddles.signal.md): Pass one offer, answer, candidate or goodbye from you to another person in the huddle, so your two devices can connect to each other (a mesh, up to 4 people). The room keeps nothing. delivered is how many of their open sockets got it
- [huddles.speaking](../capabilities/huddles.speaking.md): Say that you started or stopped speaking.
- [huddles.start](../capabilities/huddles.start.md): Open this chat's huddle, or join it.

## Events (7)

- [huddle.ended](../events/huddle.ended.md): The huddle is over
- [huddle.invited](../events/huddle.invited.md): An outside guest was brought; whoever delivers rings or sends the link reads the contact from the huddle, not from here
- [huddle.joined](../events/huddle.joined.md): A person or agent is in the huddle
- [huddle.left](../events/huddle.left.md): Someone left the huddle
- [huddle.muted](../events/huddle.muted.md): Someone muted or unmuted themselves
- [huddle.speaking](../events/huddle.speaking.md): Who is speaking: a person or an agent started or stopped. cutOff is set on an agent a person talked over
- [huddle.started](../events/huddle.started.md): A huddle opened on a thread
