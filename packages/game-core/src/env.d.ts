// structuredClone 在 Cloudflare Workers、Node 17+ 與瀏覽器都可用；game-core 不引入 DOM／Node 型別，只宣告這一個。
declare function structuredClone<T>(value: T): T;
