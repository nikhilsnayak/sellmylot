# The SellMyLot auction

A host creates an auction, shares its link, and starts the auction when ready. Guests can watch, and bidders place bids on one item and see the current leader, next minimum bid, and time remaining. After closing, the same link shows the result and accepted bid history.

SellMyLot only runs the bidding. It takes no payments, applies no jurisdiction’s auction law and is not a party to the sale: the host and the winner settle payment and handover themselves.

## Auction lifecycle

| Phase   | What participants can do and see                                                                                                                                                                                   |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Waiting | The host has set the item title, starting price, minimum raise, and duration when creating the auction; they don’t change later. Guests can join and appear in the bidder list. The host presses Start when ready. |
| Open    | Start records when bidding opened. Retrying Start keeps the original opening. Guests can join, and bidders can bid until the deadline. The auction continues if the host disconnects.                              |
| Closed  | At the deadline, bidding closes and the auction publishes one final result. The highest accepted bid wins. An empty history shows “No bids.” New guests can no longer join.                                        |

## Glossary and rules

**Auction.** One item put up for bidding, identified by an auction ID and shared through its own invite link. A new item needs a new auction.

**Host, guest, and bidder.** The host creates the auction and owns the host controls. A guest can watch through the invite link. Joining under a name makes a guest a bidder, eligible to bid once the auction opens. The host cannot bid.

**Session.** One private session identifies one caller. Tabs that share the session cookie act as the same caller. Reopening the link restores the caller’s role while the session is available. SellMyLot has no accounts or profiles. Cross-device identity recovery is deferred.

**Bidder list.** Bidders appear in the list as soon as they join and keep their place across disconnects. Joining needs no ready signal. Each bidder has a public, auction-scoped ID and a name. Names are unique per auction after trimming surrounding spaces, normalizing Unicode to NFC and ignoring case.

**Starting price and minimum raise.** Bids use whole rupees. The opening bid must meet the starting price. Later bids must meet the leading amount plus the host’s minimum raise, a positive whole-rupee amount that defaults to ₹10. With a ₹100 opening bid and ₹10 raise, ₹115 qualifies and sets the next minimum to ₹125.

**Bid request.** One deliberate submission authorizes one exact amount and gets one bid ID. The auction records the decisions it makes while bidding is open. A retry with that ID returns its recorded decision, even after closing or after a higher bid. A bid that first arrives after the deadline is refused with `BiddingNotOpen` and not recorded. Reusing the ID from another bidder or with a changed amount fails with `BidIdReused`. Raising the amount requires a fresh action. A new bid from the current leader is rejected. Accepted bids are final.

**Recorded bid and accepted bid.** The auction decides one bid at a time, in arrival order, and records each decision durably with its bid ID. A bid qualifies only if it arrives strictly before the deadline. If two bidders bid the same amount, the first is accepted and the second then falls below the new minimum.

**Soft close.** An accepted bid with less than 10 seconds left moves the deadline to 10 seconds after that bid, so nobody wins by sniping the last instant. The deadline is therefore the later of the opening plus `duration` and the newest accepted bid plus 10 seconds. The entity stores only the opening and derives the deadline, so the deadline never moves earlier, and the auction ends only after 10 quiet seconds.

**Auction view.** Show committed price and leader changes live. Clients count down to the shared deadline on their own clock and reload the full auction view on reconnect. Show accepted bids newest first with bidder name and amount to everyone with the link. Rejected attempts are visible only to the bidder. Once an auction has a bid, its last 6 seconds are called on the clock: “Going once”, then “Going twice” from 3 seconds, and a late bid shows the clock going back to 0:10. The closed auction tells each viewer their own result: the winner that they won, the host what the sale made over the starting price, a bidder who lost how far short their best bid was, and everyone else who won. The result animates for anyone who opens it within 30 seconds of the close, by their own clock, and only the winner and the host get confetti; after that it shows still.

## Auction contract

Clients call Effect RPC at `/rpc` on their own origin. The web app's Worker forwards it through a service binding to the private backend Worker in `apps/backend`. The Worker resolves the caller from the private session and calls an `Auction` entity. Each auction ID addresses one entity backed by its own Durable Object SQLite.

Browsers carry the session in a `__Host-` prefixed, HttpOnly, Secure, `SameSite=Lax` cookie. The browser calls the API on the app’s own origin, so the backend needs no CORS. The backend never stores the session ID: it hashes it with SHA-256 into a session digest, and the entity identifies callers by that digest.

| RPC      | Browser input                  | Entity input                 | Domain errors                                                                                   |
| -------- | ------------------------------ | ---------------------------- | ----------------------------------------------------------------------------------------------- |
| `Create` | `auctionId`, `title`, `terms`  | `session`, `title`, `terms`  | `AuctionIdTaken`                                                                                |
| `Watch`  | `auctionId`                    | `session`                    | `AuctionNotFound`                                                                               |
| `Join`   | `auctionId`, `name`            | `session`, `name`            | `AuctionNotFound`, `AuctionClosed`, `HostCannotJoin`, `BidderNameTaken`                         |
| `Start`  | `auctionId`                    | `session`                    | `AuctionNotFound`, `OnlyHostCanStart`                                                           |
| `Bid`    | `auctionId`, `bidId`, `amount` | `session`, `bidId`, `amount` | `AuctionNotFound`, `NotABidder`, `BiddingNotOpen`, `BidIdReused`, `BidTooLow`, `AlreadyLeading` |

Every RPC returns an `AuctionView`; `Watch` streams one now and another after every change. A view has `auctionId`, `title`, `terms`, `bidders`, `role`, `phase`, and `presence`. The `terms` are the bidding rules: `startingPrice`, `minimumRaise`, and `duration`. The caller’s `role` is `Host`, `Guest`, or `Bidder`. The `Bidder` variant includes `bidderId`, which points to its entry in `bidders`. The `phase` is `Waiting`, `Open` with when it `opened` and its accepted `bids`, or `Closed` with when it closed (`closedAt`, the final deadline) and its `bids`; bids are newest first. Clients derive the deadline with the shared `deadlineOf` rule. `presence` lists the bidders watching now and counts `spectators`: everyone else watching except the caller. A closed tab can take up to a minute to leave `presence`.

Session middleware runs on every RPC. It keeps a valid session or issues a new one, and renews the cookie on each response, so no RPC ever runs without a session and the client never manages one.

```ts
interface Bidder {
  readonly id: BidderId;
  readonly name: string;
}
```

- **Create.** The client picks a random 128-bit auction ID per deliberate creation and reuses it when retrying transient failures, so the auction ID is the idempotency key. Every RPC is safe to retry, so the client retries every transient failure. A one-off request (Create, Join, Start, Bid) gets 5 seconds per attempt and 15 seconds in all, then the client tells the user the server is taking too long. The entity initializes the auction once. A repeat from the same session with the same title and terms succeeds; anything else returns `AuctionIdTaken`. A brand-new browser whose very first request loses its response retries under a new session, gets `AuctionIdTaken` and leaves an orphan auction; this is accepted. The title must be trimmed, non-empty and at most 80 characters; the client trims it. `startingPrice` and `minimumRaise` are positive whole-rupee amounts up to ₹1 crore, both required; the create form fills in a ₹10 raise. `duration` is an Effect `Duration` in positive whole seconds up to 24 hours, encoded as an ISO 8601 string such as `PT1M`. Bid amounts have no cap beyond the minimum.
- **Watch.** Anyone with the invite link can watch the auction. The entity resolves the caller’s role from their session and pushes a fresh view on every join, start, bid, presence change, and close. Session IDs stay private. The backend sends a fresh view every 25 seconds while nothing changes. The client treats 40 seconds without one, or a transient failure, as a lost connection: it shows “Reconnecting…” over the last view, or says it can’t reach SellMyLot if no view has arrived yet, and resubscribes. Any other failure stops updates: the client keeps the last view out of reach, or explains the failure, and offers a reload. A missing auction instead links to creating one.
- **Start.** Only the host can start. Start records now as the opening, so the deadline starts at now plus `duration`; repeating it returns the auction unchanged.
- **Join.** The entity assigns the bidder ID on the first successful join. For a new bidder, the auction must not be closed, and the name must be trimmed, NFC-normalized, at most 40 characters and unique in the auction, ignoring case; the client trims and normalizes it. Check for existing membership before checking name availability. A repeat join returns the same bidder ID and current name, even if the newly submitted name is taken.
- **Bid.** The bidder chooses the amount: the next minimum, or a jump of four or nine raises above it. The client sends it with a fresh random bid ID per press and ignores presses until the auction view moves past the bid it was answering. The entity records every decision under that ID, so a retry returns the same outcome.

## First milestone

Run locally with `pnpm dev` and a text-only item. Keep the host session separate from the two bidder sessions.

1. The host creates an auction at ₹100 with a ₹10 minimum raise. Two guests follow the link, see the waiting auction, and join as bidders.
2. The host presses Start. Both bidders see the same deadline and bid ₹100.
3. The auction accepts the first recorded bid and privately rejects the other. Both browsers show the same leader and a ₹110 minimum. The public history contains one bid.
4. The host disconnects. A late bid pushes the clock back to 0:10. After 10 quiet seconds the auction declares the winner. Reopening the link shows the same result.

Durability is expected throughout. Exercise retry and reconnect behavior through user actions. An optional item photo using R2 is a later learning exercise.
