# @stellar-tags/events

Wait for Stellar Tags payment requests through Server-Sent Events.

```ts
import { waitForPaid } from "@stellar-tags/events";

const payment = await waitForPaid("request-id", { timeoutMs: 5 * 60 * 1000 });
console.log(payment.transactionHash);
```
