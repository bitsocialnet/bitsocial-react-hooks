<p align="center">
  <img src="docs/assets/readme/social-preview.png" alt="Bitsocial React Hooks — Build decentralized, serverless social apps with React using a familiar hooks API." width="640" />
</p>

# Bitsocial React Hooks

<p><strong>Build your corner of the internet.</strong></p>

React hooks for communities, feeds, conversations, profiles, accounts, and publishing on the [Bitsocial protocol](https://bitsocial.net). Bring your own interface; the hooks connect it to shared protocol state through Zustand stores.

[**Documentation**](https://hooks.bitsocial.net/) · [**Try the playground**](https://hooks.bitsocial.net/#playground) · [API & recipes](docs/reference.md) · [npm](https://www.npmjs.com/package/@bitsocial/bitsocial-react-hooks)

[![The Bitsocial React Hooks playground: editable React code beside a social feed with author portraits, post images, and reply counts.](docs/assets/readme/playground.jpg)](https://hooks.bitsocial.net/#playground)

*Edit a component and see the result. The playground uses simulated content and publishes nothing.*

Supports **React 16.8+**. Used by [5chan](https://github.com/bitsocialnet/5chan).

## Start building

Add the package to an existing React app:

```bash
yarn add @bitsocial/bitsocial-react-hooks
```

Render this component in the browser with an existing community name:

```jsx
import { useCommunity } from "@bitsocial/bitsocial-react-hooks";

export default function CommunityCard({ name }) {
  const community = useCommunity({ community: { name } });

  if (!community.hasCachedData) {
    return (
      <p role="status">
        {community.error?.message || "Loading community…"}
      </p>
    );
  }

  return (
    <article>
      <h1>{community.title || name}</h1>
      <p>{community.description}</p>
    </article>
  );
}
```

The package initializes a local account automatically. You can also identify a community with `{ publicKey }`, or pass both `{ name, publicKey }`. Hooks share cached data and subscriptions; use `syncState` when you need to show background refresh progress.

Feeds and replies can contain removed or deleted comments: communities choose per sort whether to publish them, and the hooks do not filter them. Check `comment.removed` and `comment.deleted` before rendering a comment, whichever hook returned it.

Version 0.7.0 exposes the signer as `author.publicKey` and checks the normalized spelling of author and community names. Clients can show a spelling suggestion from `error.details.normalizedName` and an `unconfirmed` status while a publish awaits recovery. See the [client migration guide](docs/clients.md#migrating-to-070).

The NFT avatar APIs (`useAuthorAvatar` and `setAuthorAvatarsWhitelistedTokenAddresses`) are deprecated and retained for compatibility. For profile avatars, use `suggested.avatarUrl` from the verified [BSIP-14 author community](https://github.com/bitsocialnet/BSIPs/blob/master/BSIPS/bsip-14.md#finding-a-profile) at the author's signer key. Discover profiles on demand and reuse cached profiles for inline avatars; see the [migration guidance](docs/reference.md#legacy-nft-avatar-apis).

## Profiles, replies and media

Use `useAccount()?.karmaByCommunity?.[address]` for a breakdown of votes on locally known comments. `useAuthor({ authorAddress, commentCid }).knownCommunityRoles` lists roles found in cached communities. Both depend on what this device has loaded.

`useCommentMedia({ comment })` classifies the primary link and reads the thumbnail without fetching it. `useReplies` can show validated inbox replies before a page arrives. An empty nested list accepts its first replies automatically and buffers later arrivals. See the [comments reference](docs/reference.md#comments-hooks) for streaming options and optimistic edit metadata.

A reply stops if preparation changes its selected parent or thread. To check filtered fields such as media URLs before signing, pass [`validatePreparedComment`](docs/reference.md#approve-a-prepared-comment) to `usePublishComment`.

Use [`retryFailedComment`](docs/reference.md#retry-a-failed-comment) from `usePublishComment` to retry a failed post or reply in place. Pass the row from the account hook and keep its original publish options. If the user cancels an unanswered challenge during a retry, offer Retry again only after the draft is saved as failed.

## Built-in Ethereum wallets

New accounts derive a separate Ethereum key. Existing built-in wallets keep their address so passes stay usable. **Upgrading changes the result of the private-key helper.** Use [the account-aware wallet APIs](docs/reference.md#built-in-ethereum-wallets) for existing accounts. Never import a PKC signer seed into a wallet.

## Private account history

[Encrypted account sync](docs/reference.md#encrypted-account-sync) is opt-in and needs a user-selected store. A second device recognizes pseudonymous posts through synced or imported history. Community-provided author tags are ignored.

## Explore the docs

Read the guides at [hooks.bitsocial.net](https://hooks.bitsocial.net/), or browse their source here:

- [Quickstart](website/content/quickstart.md) — build your first feed.
- [Core concepts](website/content/concepts.md) — communities, accounts, state, and publishing.
- [Full API and recipes](docs/reference.md) — the complete hook reference and practical examples.
- [Mock content](docs/mock-content.md) — develop a UI with sample data.
- [AI context](website/content/ai.md), [llms.txt](llms.txt), and [llms-full.txt](llms-full.txt) — documentation for your coding assistant.

### Run the website locally

The site lives in [`website/`](website/README.md). To open the playground and docs in your browser:

```bash
cd website
corepack yarn install --immutable
corepack yarn start
```

## Contribute

Use Node 22.24.0 from `.nvmrc` and the repository's pinned Yarn 4 release. The package supports Node `^22.23.5 || ^24.22.3 || >=26.15.1`. See the [0.9.0 migration guide](docs/clients.md#migrating-to-090) before upgrading an existing client.

```bash
nvm install
nvm use
corepack yarn install
corepack yarn build
```

Read the [contributing guide](CONTRIBUTING.md) before opening a pull request, then [testing and development](docs/testing.md) and [verification](docs/agent-playbooks/verification.md) for focused checks. Keep API examples aligned with the public exports and types; after documentation changes, run `corepack yarn llms:generate`.

## License

[GPL-3.0-or-later](LICENSE).
