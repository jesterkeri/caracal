# Caracal

**A smart wallet for Nigerian freelancers paid from abroad. It runs on Stellar, and only the freelancer holds the keys.**

Built for the Stellar Buildathon 2026 (Nigeria chapter). Testnet only.

Live app (Stellar testnet): https://caracal-wallet.vercel.app

Demo video: https://youtu.be/USY7pqwfqfY

> Status at submission, 1 December 2026. This README tracks what is real. Anything not marked **live** is not built yet.

## Try it on testnet

1. Open the live app, sign in with Google and create your passkey wallet.
2. Get test USDC: Circle's faucet (https://faucet.circle.com, Stellar testnet) can send to your wallet's address (shown under Receive money and on Cash out). It can take a few minutes to arrive, and it shows on Cash out, not yet on Home (see Money arrived below). An in-app test USDC drip is next.
3. Set your split, create an invoice and open its pay link. Pay it from a Caracal wallet in a browser where that wallet was created or connected before.

## What is in the app

| Page | What it does |
|---|---|
| Sign in and setup | Google sign-in, then a passkey smart wallet and the person's own split contract, created in two steps with fees sponsored |
| Home | Safe to spend in naira (until there is a current tax estimate, the card shows the Spend pot balance and says nothing is taken off it yet), the three pots, Receive money (send an invoice or copy the wallet address) and Cash out |
| Invoices | New invoice with a due date (7, 14 or 30 days, or a day on the calendar) and drafts; the passkey opens it on chain and gives a pay link to copy or share; a list of what is waiting, paid, cancelled or needs a look |
| Pay link | The client pays from their own Caracal passkey wallet: the exact USDC amount goes into the freelancer's split contract, which splits it in the same transaction. The contract already accepts a payment authorised by any Stellar account; paying from other Stellar wallets (Freighter, Lobstr, xBull) on the pay page is next. Until an indexer is set up, the pay page connects a Caracal wallet only in a browser where that wallet was created or connected before |
| Money | The pots, payments as they arrived, and the split slider |
| Tax | A naira estimate for 2026 from the payments on chain, with every rule and source shown; answers are kept per wallet so the estimate runs on its own next time |
| Cash out | A SEP-24 withdrawal through the SDF test anchor |
| Profile | Wallet address, appearance, amounts in naira or USDC, sign out |

## The problem

Ada is a designer in Lagos with a client in London. She gets paid in dollars, but her rent, bills and tax are in naira. Since 1 January 2026, the Nigeria Tax Act 2025 and NRS guidance on virtual assets say income received in crypto is taxable at its naira value. She has no tool that tells her:

- how much of this payment is not really hers, because it is owed as tax,
- what she can safely spend this month once rent and her savings goal are covered,
- how to turn dollars into naira without handing her money to someone else.

So she guesses. She over-spends in a good month, and the tax bill or the yearly rent arrives as a shock.

## What Caracal does

1. **Sign up with Google and a fingerprint.** Caracal creates a passkey smart wallet on Stellar. There is no seed phrase and no XLM to buy, because Caracal sponsors network fees.
2. **Send an invoice.** The client gets a pay link and pays the invoice straight into Ada's split contract in USDC from their own Caracal passkey wallet, with one passkey approval and the network fee covered. Paying from other Stellar wallets, and paying with XLM converted on the Stellar DEX, are planned.
3. **The split happens on chain, in the same transaction as the payment.** A Soroban contract that only Ada controls sorts the payment into a tax pot, a savings goal and spendable money, and records the invoice it paid.
4. **Prepare for tax, in naira, with the law shown.** Every invoice payment recorded by the split is valued in naira on the day it arrived (USDC sent straight to the wallet is not counted yet; see Money arrived under Not done yet). The estimate names the rule and source behind each line, and it refuses to show a number when data is missing or stale. Caracal prepares records for Ada and her accountant. It does not file returns or pay tax.
5. **Safe to spend.** One naira number: the spendable pot minus the rent and bills building up that it does not already cover. The tax and goal pots are already set aside, so they are not subtracted twice. Tap it to see the formula.
6. **Cash out** through a Stellar anchor (SEP-24). On testnet this uses the SDF test anchor, which is a simulated withdrawal, not naira reaching a bank. A live naira payout needs a licensed anchor partner. Caracal shows a sourced note on stamp duty and deducts nothing for it.

Caracal never holds user funds or keys. It is an estimate tool, not a tax adviser.

## Stellar depth

```mermaid
flowchart LR
  W["Passkey smart wallet<br/>(Soroban smart account)"] -->|opens| I["Invoice on chain"]
  C["Client's Caracal wallet"] -->|"pays the pay link<br/>(USDC deposit)"| S["Split contract<br/>Tax / Goal / Spend"]
  I --> S
  S -->|"split events<br/>(Soroban RPC)"| T["Naira tax estimate<br/>(CBN rate per day)"]
  W -->|"SEP-45 auth + SEP-24"| A["SDF test anchor<br/>(simulated cash-out)"]
```

| Step | Stellar feature | Status |
|---|---|---|
| Sign-up | Passkey smart wallet: a Soroban smart account via `smart-account-kit` and OpenZeppelin smart accounts | **live**, e.g. [wallet](https://stellar.expert/explorer/testnet/contract/CDK24QZKOWOF3JPDLFQI4YAGIUYJO4YBLFFMOS6BK3SQ2HAPICZL3FGX) |
| No XLM needed | Fee sponsorship: our `/api/relay` server route builds and signs each transaction, then OpenZeppelin Channels fee-bumps it (wallet creation goes through SDF's testnet relayer proxy). Live for both: a passkey wallet deploying its own split contract went through Channels ([tx](https://stellar.expert/explorer/testnet/tx/81842cbc7b1a31b0492eca57c954e865a0d4ddd08f879054cb864d8e05e349a4)) | **live**: [deploy tx](https://stellar.expert/explorer/testnet/tx/77975e3e1a03c93603a03515566dc984eb22668336b7a60a6916163bcd9cf727), fee paid by the sponsor |
| Client pays | Direct USDC `deposit` into the split contract from the invoice's pay link, signed by the client's Caracal passkey wallet | **live** for USDC from a Caracal wallet. Paying with XLM through a `path_payment_strict_receive` on the Stellar DEX is planned |
| Payment arrives | Soroban split contract, one per user, emitting a `split` event per payment | **live** on testnet: [contract on the current code](https://stellar.expert/explorer/testnet/contract/CDKI3ZD4DK5EGXK523CR73NV75TBT5RPUB3J52X4I4GK3YE36NSNAWHA). An invoice opened and paid through its pay link from another Caracal wallet on 1 Dec, on a split running the current code: [split contract](https://stellar.expert/explorer/testnet/contract/CB5US24FACPCAGTOKHPPKFV4EKNMXEUK7OHAM2VKN3ETPMPNATOYRQQH), [invoice](https://stellar.expert/explorer/testnet/tx/8c09117ddb82cbab49579e25fe3c19729471843911acb314deb1f71f8e937623), [payment and split](https://stellar.expert/explorer/testnet/tx/2a0f31a3b1d958ad06d125bbfa93d7e9370db19576a6b100cb198d238221dc66). An earlier one on the 25 Nov code: [invoice](https://stellar.expert/explorer/testnet/tx/bc24a22ffcc4d69fe8b0d4538157df16f22c7b4f8f7db3bfa599aa7b94d633a3), [payment](https://stellar.expert/explorer/testnet/tx/7b4c51da532d16c49ff331b808b4decc7e02ddfe9ac0bc6c3d8f0260e48634fb) |
| Invoice match | The owner opens each invoice on chain with its exact amount. A payment must quote the invoice and pay exactly that amount, once, so nobody can block an invoice by paying 1 stroop first | **live**: contract and app (open, pay link, pay, cancel) |
| Ledger | The tax estimate reads the split contract's events straight from the public Soroban RPC (`getEvents`), and refuses to estimate when that history window does not reach back far enough | **live**. An indexer that keeps the full history is planned |
| Cash-out | SEP-24 interactive withdraw with SEP-45 auth on the SDF test anchor | **live** on testnet (a simulated withdrawal, not naira reaching a bank) |
| Naira value | Reflector has no NGN feed, so each payment is valued at the Central Bank of Nigeria's official NFEM rate for its day, read from the CBN and labelled as such | **live** |
| Bonus | Claimable balances, CCTP inbound USDC | only if time allows |

Details and sources for every choice are in [docs/research/verify-2026-11-25.md](docs/research/verify-2026-11-25.md).

## Repo layout

| Path | What |
|---|---|
| `apps/web` | Next.js app, mobile first |
| `contracts/split` | Soroban split contract (Rust) |
| `packages/tax` | Tax engine: pure TypeScript, rules as data versioned by tax year |
| `packages/stellar` | Shared Stellar helpers |
| `docs/` | Research, architecture, demo script |
| `docs/archive/` | The April 2026 read-only plan this project grew from |

## Who can move money

| Action | Who |
|---|---|
| Sign for the wallet | The user's passkey only |
| Withdraw or move money between pots | The user (owner) only |
| Change the split | The user only |
| Open or cancel an invoice | The user (owner) only |
| Pay an invoice into the contract | Anyone, with their own funds and their own signature, for exactly the invoiced amount |
| Upgrade or pause the contract | Nobody: there is no admin and no upgrade function |
| Pay network fees | The fee sponsor (OpenZeppelin Channels). It can pay fees and nothing else. Caracal's `/api/relay` only passes on passkey wallet deploys, split contract calls and USDC transfers, where every payer, owner and signer is a Caracal passkey wallet and every contract that runs is Caracal's (split over USDC, official WebAuthn verifier). The relay builds each transaction itself, simulates it with every signature enforced, refuses any wasm in its footprint that is not Caracal's, and signs it with a relay-only testnet account; the sponsor only adds the fee bump, so a wallet upgraded after the check cannot run new code in a sponsored transaction. Per-instance rate limits |
| Read the ledger | Anyone: the tax estimate reads the split contract's events from the public Soroban RPC. A Caracal indexer that keeps the full history is planned |
| Hold funds during a cash-out | The anchor, for the length of its own withdrawal process |

Google sign-in identifies the account in the app. It cannot sign transactions or recover the wallet. The full contract rules are in `contracts/split/README.md`.

## Run it

Requirements: Node 22+, pnpm 10 (`corepack pnpm@10.32.1`), Rust with the `wasm32v1-none` target, Stellar CLI 30.

```
corepack pnpm@10.32.1 install
corepack pnpm@10.32.1 test
cd contracts/split && cargo test
```

```
corepack pnpm@10.32.1 -C apps/web dev     # http://localhost:3000
```

Configuration goes in `apps/web/.env.local`; `apps/web/.env.example` lists every name with no values. Required: `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` (Google sign-in and invoices; a Supabase project with Google auth and the migrations in `supabase/migrations`), and `RELAY_SOURCE_SECRET` with `CHANNELS_API_KEY` (fee sponsorship through `/api/relay`; a funded testnet account and an OpenZeppelin Channels key). Optional, with testnet defaults: `NEXT_PUBLIC_STELLAR_RPC_URL`, `CHANNELS_BASE_URL`, `CHANNELS_TIMEOUT_MS`, `RELAYER_UPSTREAM`, `RELAY_TRUSTED_PROXY`, and `CRON_SECRET` (only for the deployed Supabase keep-alive schedule). Never commit real values.

## Tax figures and their sources

The 2026 rules live in `packages/tax/rules/NG/2026.json`, and every rule carries its citation. The figures were checked on 25 November 2026 against Big-4 summaries (PwC, KPMG) of the Nigeria Tax Act 2025 and NRS Information Circular 2026/21. The primary texts could not yet be fetched, so the app labels these figures as secondary sources. Withholding tax on professional fees paid in crypto is not modelled, because no source gives its rate.

## Not done yet

- Everything marked "building" or "planned" above.
- Proof of income statement, Tax ID registration help, filing reminders and full runway forecasting are roadmap items.
- Money arrived: today only a payment through an invoice's pay link is split into Tax, Goal and Spend. USDC sent straight to the wallet address stays in the wallet, and Receive money says so. Next, Caracal will notice such a payment and ask what it was for and whether it goes through the split, then sort it into the pots and count it in the tax estimate.
- Test USDC drip: a "Get test USDC" button in the app, so testers do not depend on an outside faucet.
- Split per invoice: on testnet the split can be changed at any time. On mainnet, free accounts will have one split for all their invoices.
- Expected yearly income: set at sign-up or on the Tax page, so the Tax pot share follows the tax band the person is likely to end the year in. Caracal will compare it with the income it actually sees and suggest corrections through the year, so the estimate stays close to the real tax.
- Pro tax assistant: an agent that reads the person's payments and invoices and points out lawful ways to lower their tax (reliefs not claimed, records to keep), with sources, and always as an estimate, not tax advice.
- Business accounts: sign-up for small businesses to manage revenue, invoices and business taxes alongside personal ones.
- Bank linking, cards and mainnet are out of scope for the Buildathon.

## Licence

MIT. See [LICENSE](LICENSE).
