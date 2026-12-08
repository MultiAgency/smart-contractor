interface ImportMetaEnv {
  readonly VITE_CHAIN?: string;
  readonly VITE_CHAIN_RPC?: string;
  readonly VITE_EXPLORER?: string;
  readonly VITE_USDC_ADDRESS?: string;
  readonly VITE_USDC_NAME?: string;
  readonly VITE_USDC_VERSION?: string;
  readonly VITE_CLIENT_ACCOUNT_ADDRESS?: string;
  readonly VITE_RETIRED_CLIENT_ACCOUNTS?: string;
  readonly VITE_COMMERCE_ADDRESS?: string;
  readonly VITE_BOOKS_ADDRESS?: string;
  readonly VITE_MULTIAGENCY_ACCOUNT?: string;
  readonly VITE_CONTRACTOR_LOGIN?: string;
  readonly VITE_WALLETCONNECT_PROJECT_ID?: string;
}

interface Eip1193 {
  request(args: { readonly method: string; readonly params?: readonly unknown[] }): Promise<unknown>;
}

interface Window {
  readonly ethereum?: Eip1193;
}
