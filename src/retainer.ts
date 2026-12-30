const PILOT_USDC = "0.01";

export const retainerUsdc = (setting: string | undefined): number => {
  const value = setting || PILOT_USDC;
  if (!/^(?:0|[1-9]\d{0,3})(?:\.\d{1,2})?$/.test(value) || Number(value) === 0) throw new Error(`RETAINER_USDC is not an amount of USDC from 0.01 to 9999.99: ${value}`);
  return Number(value);
};
