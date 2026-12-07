export interface ChainEnv {
  readonly CHAIN: string;
}

export const onChain = (ctx: DurableObjectState, chain: string, schema: readonly string[]): void => {
  void ctx.blockConcurrencyWhile(async () => {
    if (ctx.storage.kv.get<string>("chain") !== chain) {
      await ctx.storage.deleteAlarm();
      ctx.storage.transactionSync(() => {
        ctx.storage.sql.exec("PRAGMA defer_foreign_keys = ON");
        const tables = ctx.storage.sql.exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'").toArray();
        for (const { name } of tables) ctx.storage.sql.exec(`DROP TABLE "${name}"`);
        for (const key of ctx.storage.kv.list()) ctx.storage.kv.delete(key[0]);
        ctx.storage.kv.put("chain", chain);
      });
    }
    for (const statement of schema) ctx.storage.sql.exec(statement);
  });
};
