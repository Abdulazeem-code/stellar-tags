# @stellar-tags/sep7

Dependency-free SEP-7 payment URI builder and parser.

```ts
import { buildPayUri, parsePayUri } from "@stellar-tags/sep7";

const uri = buildPayUri({
  destination: "GABCDEFGHIJKLMNOPQRSTUVWXYZABCDEFGHIJKLMNOPQRSTUVWXYZABCD",
  amount: "10",
  memo: "12",
  memoType: "id",
});
parsePayUri(uri);
```
