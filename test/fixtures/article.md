Caching is <b>easy to add</b> and <i>hard to remove</i>. This article walks through the parts that usually go wrong, with a [short guide](https://example.com/guide) at the end and a claim that needs a source.\[1\]

## Pick a key

A key must include every input that changes the answer. If it costs \$5 to compute and \$10 to store, the trade is usually worth making, but only when the key is stable across deploys.

1. Hash the inputs with a stable function:

```js
const key = hash([user, locale]);

store.set(key, value);
```

2. Version the key so that old entries expire naturally.
   - Bump the version on every schema change.
   - Never reuse an old version number.

![How a request flows through the cache](https://example.com/img/diagram.png)

## Invalidate

> There are only two hard things in computer science.<br />One of them is cache invalidation.

Compare the common strategies before choosing one, because each of them trades freshness for load in a different way and the right answer depends on your traffic.

| Strategy | Freshness |
| --- | --- |
| TTL | Stale for a while |
| Write through | Fresh |

- [x] Measure the hit rate for a full week before you change anything else about the key.
- [ ] Set up an alert that fires on a sudden drop, so a bad deploy is noticed early.

<video source="https://www.youtube.com/watch?v=dQw4w9WgXcQ" />

The hit ratio is $h / (h + m)$, and it should be watched closely over the first week after any change to the key format.

---

1. Measured on our own production traffic.
