## [0.13.1](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.13.0...v0.13.1) (2026-12-31)


### Bug Fixes

* **chain:** migrate wallet proofs and NFT reads to ethers v6 and prepare 0.13.1 ([#254](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/254)) ([0ce1060](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/0ce1060e40109e2baec6f799dcc6b2bf41162c56))



# [0.13.0](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.12.0...v0.13.0) (2026-12-29)


### Bug Fixes

* **actions:** wait for community exports to finish and prepare 0.13.0 ([#253](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/253)) ([61909d3](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/61909d3055d67c14509797265d76aa781fb6cba1))



# [0.12.0](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.11.1...v0.12.0) (2026-12-28)


### Bug Fixes

* **actions:** return the new community from createCommunity and prepare 0.12.0 ([#252](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/252)) ([3179f6a](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/3179f6ab3b7483f6882f0e3fcce12049babeaabf))



## [0.11.1](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.11.0...v0.11.1) (2026-12-22)


### Bug Fixes

* **accounts:** validate prepared comments before publication ([#250](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/250)) ([d4a753d](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/d4a753d710d17d0e2f5df99625ca07fc694cefc7))



# [0.11.0](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.10.0...v0.11.0) (2026-12-21)


### Bug Fixes

* **accounts:** save canceled comment retries before offering Retry ([#248](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/248)) ([5b15c3c](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/5b15c3c1dd56be5dd9d0d6d851fbddaf2ff2a6b5))
* **stores:** apply BSIP-25 wordfilters to every configured publication string ([#245](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/245)) ([85253d1](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/85253d12d23fce2aee00d87d0dbd993433a46f32)), closes [#227](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/227)


### Features

* **actions:** expose automatic challenge retries in publish hooks ([#246](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/246)) ([e293ea9](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/e293ea9731e3ab8126a02d0ed8f6764677a25c55)), closes [#143](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/143)
* **feeds:** count posts and communities in alternative time windows ([#247](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/247)) ([e26d88e](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/e26d88e757ef9a1c8683c8b0789ff9c6d596c944)), closes [#133](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/133)



# [0.10.0](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.9.1...v0.10.0) (2026-12-21)


### Bug Fixes

* **accounts:** keep active selection valid during account removal ([#239](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/239)) ([bab5743](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/bab57433101eccccf375122393d2344414ad8323))
* **cache:** preserve recent entries across tab rotations ([#242](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/242)) ([ad5655d](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/ad5655d82775ea853d3f6901511324e2a428f1da))
* **communities:** preserve shared sync status when another load fails ([#238](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/238)) ([424336f](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/424336f6ef014b3b412dbb826fed205c2663d80c))
* **notifications:** order watcher updates and target moderation events ([#241](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/241)) ([f520e8c](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/f520e8cacfe1c00874c3d5b6b773f9437914d22c))
* **notifications:** preserve read state and reply edits across tabs ([#240](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/240)) ([e307a38](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/e307a38ae5a36053ce03cd26df4210cd50d2e644))


### Features

* **accounts:** retry a failed comment in its original history row ([#243](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/243)) ([5efe543](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/5efe5434b7d0546767d0f77470274d95389be64b))



## [0.9.1](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.9.0...v0.9.1) (2026-12-19)


### Bug Fixes

* **accounts:** remove third-party HTTP routers from the defaults ([#235](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/235)) ([1e5d476](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/1e5d4766637069c32e62f9c575c3ba9d6caa26e1)), closes [pkcprotocol/pkc-js#729](https://github.com/pkcprotocol/pkc-js/issues/729)
* **deps:** upgrade pkc-js to 0.0.198 for hooks 0.9.1 ([#237](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/237)) ([38c7367](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/38c7367c586f960f7c22351d85ddc1b1c963d700))


### Performance Improvements

* **accounts:** share calculations and preserve unchanged notifications ([#236](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/236)) ([6a3338d](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/6a3338d12411550568f234e2e8c0d5c963608090))



# [0.9.0](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.8.0...v0.9.0) (2026-12-19)


### Bug Fixes

* **deps:** patch Vite and @libp2p/crypto ([#232](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/232)) ([d8dee1a](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/d8dee1a74c29fb1e47c5be0e24576f0c740e118b))
* **dev:** bind Portless to loopback by default ([#233](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/233)) ([03ef650](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/03ef650a11b9c4249f0497801454f577a77026ed))



# [0.8.0](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.7.0...v0.8.0) (2026-12-15)


* fix(deps)!: upgrade pkc-js to 0.0.187 and preserve legacy tipping wallets for 0.8.0 (#231) ([b6751b5](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/b6751b57df6bbd0feaba21fb8d8a6afe09fde9b7)), closes [#231](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/231)
* feat(hooks)!: separate wallet keys, sync account history and improve thread updates (#226) ([cc387ea](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/cc387eacf51adeb62bf292acad2e3224cfa78dd1)), closes [#226](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/226) [#168](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/168) [#162](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/162) [#213](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/213) [#125](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/125) [#128](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/128) [#129](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/129) [#131](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/131) [#137](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/137) [#145](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/145) [#146](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/146) [#149](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/149)


### Performance Improvements

* **accounts:** index pending comments by signer for each store snapshot ([2106984](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/2106984deb2b8fb58d6460ff342e62ea32489da5))
* **feeds:** count buffered posts in one pass before matching community aliases ([bc50c61](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/bc50c61071cb090dfaaae44ed66d7b896df9567e))
* **feeds:** skip recalculation after the last subscriber leaves ([#230](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/230)) ([8e3a307](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/8e3a307ee8be3101a5319e2f2af9606b18fa5e27))


### BREAKING CHANGES

* Upgrade Node to ^22.23.5, ^24.22.3 or >=26.13.1. Stop local board hosts and back up the entire data directory before first launch. Use account-aware wallet helpers to preserve legacy addresses.
* Seed-based ETH helpers now derive a separate address. Use the account-aware helpers for existing accounts.



# [0.7.0](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.6.1...v0.7.0) (2026-12-12)


### Bug Fixes

* **stores:** apply wordfilter/v1 with the contract's case folding and limits ([#219](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/219)) ([fd3f1d2](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/fd3f1d214a987f2c34aa2e8ac0c0fe1937e2c44f)), closes [#216](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/216)



## [0.6.1](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.6.0...v0.6.1) (2026-12-09)


### Bug Fixes

* **crosspost:** derive author and community addresses from the embedded record, and prepare 0.6.1 ([#222](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/222)) ([3765e38](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/3765e38499cf9a9792fd57448d7f6a6f85e8ff4c)), closes [#221](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/221)



# [0.6.0](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.5.2...v0.6.0) (2026-12-09)


### Features

* **notifications:** notify authors when mods approve, disapprove, or remove their comments, and prepare 0.6.0 ([#220](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/220)) ([5bccf80](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/5bccf800e213a3751eca55cba6c969557dcedd9b))



## [0.5.2](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.5.1...v0.5.2) (2026-12-08)


### Bug Fixes

* **deps:** upgrade pkc-js to 0.0.174 and prepare 0.5.2 ([#215](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/215)) ([74c1a51](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/74c1a5179d21592dcc416c276e196eb1b9ea80ba)), closes [pkcprotocol/pkc-js#662](https://github.com/pkcprotocol/pkc-js/issues/662) [pkcprotocol/pkc-js#660](https://github.com/pkcprotocol/pkc-js/issues/660) [pkcprotocol/pkc-js#659](https://github.com/pkcprotocol/pkc-js/issues/659)



## [0.5.1](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.5.0...v0.5.1) (2026-12-05)


### Bug Fixes

* **accounts:** merge a backup of an account already on the device into it, and prepare 0.5.1 ([#212](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/212)) ([efed16b](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/efed16b01e18a86ab44a8b1b2cb48b4af349b28e))



# [0.5.0](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.4.3...v0.5.0) (2026-12-03)


* feat!: use the BSIP-13 registry and exact community names ([fb7be76](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/fb7be7698359a2f1c9d0bc2f0618066014c2e1b5)), closes [#207](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/207) [#208](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/208)


### Features

* **notifications:** add individual read, unread, and delete actions ([#210](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/210)) ([e32eef8](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/e32eef8801ff208295f5fe932d7fea637e50877b))


### BREAKING CHANGES

* Use the board's current recorded name or public key in app routes, subscriptions, and feeds. Old .eth aliases and the hooks helpers for combining them with .bso are removed. A comment signed under a different name does not belong to the current feed, even if the names shared a key. Upgrade and verify boards before rolling out updated clients, and provide archive links for older threads and replies.



## [0.4.3](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.4.2...v0.4.3) (2026-11-26)


### Bug Fixes

* **deps:** upgrade pkc-js to 0.0.163, keep account wallets out of other signers' publications, and prepare 0.4.3 ([#205](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/205)) ([b5e1818](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/b5e18184041373f7915b24201376d3afff2d2bed)), closes [#606](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/606) [#586](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/586)



## [0.4.2](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.4.1...v0.4.2) (2026-11-25)


### Bug Fixes

* **accounts:** load the author tag check the first time a comment needs it, and prepare 0.4.2 ([#204](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/204)) ([ffdad9b](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/ffdad9b2acb57c0076b8bb0c1753541123fe08b6))



## [0.4.1](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.4.0...v0.4.1) (2026-11-25)


### Bug Fixes

* **feeds:** treat a missing navigator.onLine as online, add setOnlineStatus ([#194](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/194)) ([def871a](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/def871a4375cea6e52ab2dc71c13d77af20eb3bc))


### Features

* **accounts:** recognize own comments across devices on pseudonymous boards ([#201](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/201)) ([dd92a3a](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/dd92a3a30b9013c0cb63953d757e4ab5f5b2f5f5)), closes [#153](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/153)



# [0.4.0](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.3.6...v0.4.0) (2026-11-25)


### Bug Fixes

* **accounts:** sign and verify author wallet proofs as BSIP-22 defines them, and prepare 0.4.0 ([#202](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/202)) ([84786f3](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/84786f3fcee44c11be6f422c90b6fcd299909491)), closes [#186](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/186)


### BREAKING CHANGES

* **accounts:** validateEthWallet(wallet, authorPublicKey) takes the key address of the account's signing key (account.signer.address, 12D3KooW...) instead of author.address, and rejects a proof in the old format. To sign an external wallet in, have it sign getWalletMessageToSign(account.signer.address, walletAddress, timestamp) from @bitsocial/bitsocial-react-hooks/author-wallet-proof. An account signed in to an external wallet with an old-format proof is signed out of it when it loads and has to sign again.



## [0.3.6](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.3.5...v0.3.6) (2026-11-24)


### Features

* **accounts:** show a pending ban on the post it was published from, and prepare 0.3.6 ([#200](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/200)) ([1d5225c](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/1d5225c03e690324400b1b20974bdc95ec8abc5d))



## [0.3.5](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.3.4...v0.3.5) (2026-11-23)


### Bug Fixes

* **accounts:** keep a failed comment failed after a reload, and prepare 0.3.5 ([#198](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/198)) ([35add4c](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/35add4cdc64761562c8af514be17a773c492c591))


### Features

* **website:** add Vercel Web Analytics to hooks.bitsocial.net ([#196](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/196)) ([74e3b05](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/74e3b058ac4ef7520766fdf7ead80327e7124ec3))



## [0.3.4](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.3.3...v0.3.4) (2026-11-21)


### Bug Fixes

* **actions:** tell publish onError whether the error is final, and prepare 0.3.4 ([#197](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/197)) ([8076c21](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/8076c21dc76a5e8b8633a9fc44f8ea2bf8ddbb9d))



## [0.3.3](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.3.2...v0.3.3) (2026-11-21)


### Bug Fixes

* **deps:** upgrade pkc-js to 0.0.154 and prepare 0.3.3 ([#195](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/195)) ([1071165](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/107116519a9f3bdacc568132651e9a769cb0c42b)), closes [#573](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/573) [#534](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/534) [#564](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/564)



## [0.3.2](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.3.1...v0.3.2) (2026-11-20)


### Features

* **communities:** report each community's load status in useCommunities ([#193](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/193)) ([66b3408](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/66b340860ce75aaf929bcd5151d2bb063271c408))



## [0.3.1](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.3.0...v0.3.1) (2026-11-20)


### Bug Fixes

* **hooks:** report failed loads in useComment, useFeed and useCommunity ([#192](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/192)) ([124958f](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/124958f2f09d47664d22e1f3e340a6e312c9e08e))



# [0.3.0](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.2.6...v0.3.0) (2026-11-19)


### Bug Fixes

* **actions:** key challenge answers by challenge index for pkc-js 0.0.152 ([#191](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/191)) ([41fd00b](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/41fd00b77498943578e4662fe58a8fe220fdfce3)), closes [#188](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/188)


### BREAKING CHANGES

* **actions:** pkc-js 0.0.152 keys challenge messages by challenge index (the position in community.challenges, as a decimal string) and rejects arrays, with no compatibility path, so challenges only complete when the client and the community both run pkc-js 0.0.152 or later. Read challenge.challenges as a record that holds only the pending challenges, for example { "0": {...}, "3": {...} }, instead of an array: sort Object.entries(challenge.challenges) by numeric key and keep each key as that challenge's index. Answer with publishChallengeAnswers({ [challengeIndex]: answer }) with one key per entry (a challenge completed without input, such as a self-verifying iframe, answers "" under its own key), and key challengeRequest.challengeAnswers pre-answers the same way, leaving out challengeAnswers when there are none (pkc-js rejects an empty record). publishChallengeAnswers() called without answers, with [] or with {} now rejects. Array answers keep working through a deprecated positional mapping.



## [0.2.6](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.2.5...v0.2.6) (2026-11-17)


### Bug Fixes

* **feeds:** add updatedFeed and bufferedFeed to the useFeed result type ([#187](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/187)) ([253487d](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/253487d1f1bd5fdf634e81124f89cbb148322839))



## [0.2.5](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.2.4...v0.2.5) (2026-11-17)


### Bug Fixes

* **deps:** upgrade pkc-js to 0.0.151 ([8f8f7f0](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/8f8f7f0b2a5a73d2d8768a920b1193dd05dcd082))



## [0.2.4](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.2.3...v0.2.4) (2026-11-16)


### Bug Fixes

* **agents:** reject stale Cursor skill links ([cac98ef](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/cac98ef5927b8f400a454856b56ac96bfe05e763))
* **deps:** upgrade pkc-js to 0.0.148 ([e7c7367](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/e7c736712b8b4e15cac26a01de95887831a14ee5))



## [0.2.3](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.2.2...v0.2.3) (2026-11-12)


### Bug Fixes

* **accounts:** keep account comments, votes and the account list consistent ([#169](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/169)) ([6d5279c](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/6d5279c0eecac9e6c46f68176f08db29dd077c12))
* **actions:** bind publish hook abandon and results to each publication ([#171](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/171)) ([d0d8ca4](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/d0d8ca441ce72d87627c257d25ac4a67f41755d0))
* **feeds:** fix stuck and stale states in feeds, replies and author comments ([#179](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/179)) ([9b4e846](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/9b4e84678c325c66f11928f5e9e72b530cd3ce0e))
* **feeds:** honour published pinned placement and preloaded page sorts ([#182](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/182)) ([af31eb5](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/af31eb570175b8803e6f5bd9c07ae3b25a22dff7)), closes [#95](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/95) [#96](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/96) [#97](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/97) [#95](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/95) [#96](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/96) [#95](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/95) [#96](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/96)
* **hooks:** stop read hooks reporting results of previous inputs ([#175](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/175)) ([30ba3e1](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/30ba3e13ae8bca7c3e2d00bad11cb24ca1563b8f))
* stop orphaned test-server daemons, report e2e failures and space out mesh WebGL retries ([#181](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/181)) ([4fa6b8d](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/4fa6b8df26fcc92746c63947daf40ed929edb515))
* **stores:** close update races in the comment, community and page stores ([#173](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/173)) ([6629f8c](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/6629f8ce6cce51cd9773760acef47f5d1260d3bf))
* **stores:** stop invalid replies, stuck page retries and stale cache databases ([#177](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/177)) ([2f30a8a](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/2f30a8ae1b054803c2ee952773f059e0a4552d40))


### Features

* **accounts:** drop deleted communities and add account, vote and reply metadata ([#183](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/183)) ([420611a](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/420611a2f240b227d1115a09d081578c35b1a90c)), closes [#144](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/144) [#138](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/138) [#126](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/126) [#123](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/123) [#144](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/144) [#138](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/138)
* **feeds:** add accountComments.limit and includeBlockedCids feed options ([#184](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/184)) ([deef572](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/deef5729cfca161b149de2e2dcb086b2692af3bf)), closes [#141](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/141) [#136](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/136) [#136](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/136)



## [0.2.2](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.2.1...v0.2.2) (2026-11-07)


### Bug Fixes

* **feeds:** drop community pages a community update no longer links to ([779abd5](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/779abd51301ee14be6b4a1d837d469eb3e61e698)), closes [bitsocialnet/seedit#869](https://github.com/bitsocialnet/seedit/issues/869)



## [0.2.1](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.2.0...v0.2.1) (2026-11-06)


### Features

* **accounts:** let clients rebuild a comment's options before its automatic republish ([#164](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/164)) ([4dae767](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/4dae767bbb8ca1bbf40318fb94e4ee5a7ac64f91))



# [0.2.0](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.65...v0.2.0) (2026-11-04)


### Performance Improvements

* **communities:** stop community updates nothing uses ([0a83c75](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/0a83c75ce22b23a6789ab1524c39b593733288c5))


### BREAKING CHANGES

* **communities:** a loaded community no longer keeps updating forever. It stops 2 minutes after the last mounted useCommunity, useCommunities, useCommunityStats, useCommunitiesStates, useAccountCommunities, useFeed or useBufferedFeeds using it unmounts, and restarts when one mounts again. Code that reads the stores directly or uses onlyIfCached gets the last stored record of a stopped community: mount one of those hooks to keep it updating, or call useFeed().reset() for a fresh record. Apps that judge a community offline by the age of updatedAt should measure that age at lastSuccessfulFetchAt while syncStatus.stoppedUntilUsed is set or useCommunity reports syncState loading after a restart, so a community that was online when it stopped does not flash offline.



## [0.1.65](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.64...v0.1.65) (2026-10-31)


### Bug Fixes

* **communities:** keep the last retriable error for useCommunity ([46d3909](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/46d3909a151e77375889ff314e01a759663afb02))



## [0.1.64](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.63...v0.1.64) (2026-10-31)


### Bug Fixes

* **types:** preserve open comment type compatibility in 0.1.64 ([278465b](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/278465bb3a8473e212f7817c73edc1fc193eb76a))



## [0.1.63](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.62...v0.1.63) (2026-10-31)


### Bug Fixes

* **deps:** align UnixFS runtime with upgraded exporter ([0d47cbf](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/0d47cbfe3ba8817424ba2f3c93d47c6efbfd4436))


### Features

* **comments:** support gallery attachments with pkc-js 0.0.132 ([30917de](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/30917de84151aae1808b46951b6fcadaba55446f))



## [0.1.62](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.61...v0.1.62) (2026-10-30)



## [0.1.61](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.60...v0.1.61) (2026-10-29)



## [0.1.60](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.59...v0.1.60) (2026-10-28)


### Bug Fixes

* **comments:** freeze autoUpdate false comments after the update requested on open ([b98e7a5](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/b98e7a59fb8b1e635943efe3a54801769e4c0ec9))



## [0.1.59](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.58...v0.1.59) (2026-10-27)


### Bug Fixes

* **accounts-store:** link previousCommentCid to comments stored by hooks <= 0.1.51 ([#161](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/161)) ([8efb6b5](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/8efb6b597ab14eb90285b398fd6df9e2a0fe3360))



## [0.1.58](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.57...v0.1.58) (2026-10-24)


### Bug Fixes

* **accounts-store:** keep video dimensions when the audio probe loads first ([eaa808b](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/eaa808b53c8a849a49f884c89a84ac5e6121440f))


### Features

* **accounts-store:** reject author and community names with uppercase letters ([999dbd2](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/999dbd215af0d20a1c345a1e90c842ab38d1d0d1)), closes [#160](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/160)



## [0.1.57](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.56...v0.1.57) (2026-10-21)



## [0.1.56](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.55...v0.1.56) (2026-10-21)


### Performance Improvements

* **comments:** validate comments without waiting for accounts ([#158](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/158)) ([b5a833c](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/b5a833c4828b5f4c8156be3ac4f7f1004debef16))



## [0.1.55](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.54...v0.1.55) (2026-10-20)


### Features

* **comments:** add validateComment for comments from untrusted sources ([#157](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/157)) ([cd4005d](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/cd4005d145668175967cb6cef0b9eac5b42e4320))


### Performance Improvements

* **communities:** hydrate cached communities without redundant clones and writes ([#156](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/156)) ([cd691cb](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/cd691cb063afc704263638c224b155cb27cd4278))



## [0.1.54](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.53...v0.1.54) (2026-10-19)


### Bug Fixes

* **bundle:** stop shipping mock content and Node polyfills to apps ([#155](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/155)) ([49a1e80](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/49a1e80d9db3b4678d7a9ef3e502ea2b4188cdb4))



## [0.1.53](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.52...v0.1.53) (2026-10-18)


### Bug Fixes

* **feeds:** keep each community's order in feeds over several communities ([846c2ec](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/846c2ec5baaf9a61491a3a6a87fae9b8048be9cc))
* **website:** drop the focus frame around the playground editor ([983482e](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/983482e4c47cb08562b25c6bba5e62e66046ccc9))
* **website:** give the builders community a proper icon ([1dc5109](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/1dc5109d957c80f60f5ff90c80d2f94224e249fb))
* **website:** make playground previews look like a social app ([ffa687a](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/ffa687a4c21f21ff13f43550ced4b6dd105694df))
* **website:** swap the theme toggle icon and clear the mobile hero center ([046509a](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/046509aace4431ffc8a2d291230850ffe384f3f0))
* **website:** use Lucide icons and clearer copy controls ([eed053e](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/eed053ea8202149a1c38e908edee875aa3fcad95))


### Features

* **docs:** add interactive developer website ([eb4346e](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/eb4346e416c3129f70b48e588335b11e31da52a6))
* **feeds:** report which communities of a feed still have posts to load (release 0.1.53) ([215bc94](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/215bc94c38c7b0a0a1c4fa3eb978d0b2aec6279b))
* **website:** move islands to React and make the playground editable ([029c40e](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/029c40ef381241680cb11ce192c0af81e3514e33))



## [0.1.52](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.51...v0.1.52) (2026-10-17)


### Bug Fixes

* **accounts:** keep the published author on pseudonymous account comments (release 0.1.52) ([792b83c](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/792b83c9451d39b92b63effe59e46861809b0053))



## [0.1.51](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.50...v0.1.51) (2026-10-16)


### Bug Fixes

* **feeds:** keep a community's order for a sort file under a built-in name (release 0.1.51) ([a06f8e5](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/a06f8e59a9024b409948be3f4f4da0a5e7506787))



## [0.1.50](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.49...v0.1.50) (2026-10-14)


### Bug Fixes

* **comments:** settle refresh on a comment another instance already updates (release 0.1.50) ([823db53](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/823db534f2cc7f4867169a0370d8a633bb28c8e9))



## [0.1.49](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.48...v0.1.49) (2026-10-13)


### Bug Fixes

* **comments:** wait for initial moderation before freezing (release 0.1.49) ([01c2022](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/01c20221b5311b73ebc2ae274ceb1ff1098cae62))



## [0.1.48](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.47...v0.1.48) (2026-10-11)


### Bug Fixes

* **accounts:** publish community edits over pubsub unless the pkc client hosts the community ([#120](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/120)) ([020a832](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/020a832ed459d6145e944a68ad17a7221bf56369))
* **comments:** store comment updates before caching them (release 0.1.48) ([#121](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/121)) ([6f2710e](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/6f2710ec910e32a410eb85f9e25b566727ab75ad)), closes [#179](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/179) [-#186](https://github.com/-/issues/186) [#173](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/173) [#174](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/174) [#175](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/175) [#178](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/178) [#176](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/176) [#177](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/177)


### Performance Improvements

* **bundle:** load ethers, viem, and bso-resolver on demand ([5fbf2ff](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/5fbf2ff7695a6a0f503ddd27cfcf321f44d58925))



## [0.1.47](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.46...v0.1.47) (2026-09-30)


### Bug Fixes

* **comments:** keep retrying a one-shot update after a retriable error ([0ff08c5](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/0ff08c5b97a1bcac8b73a27e8f35dea180cce22e))
* **comments:** settle refresh when an update finds nothing newer ([8b11e02](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/8b11e0243dd3bb20fb70f78a883f48e5889b5319))
* **replies:** load replies added to a preloaded page after its first reply ([55e179d](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/55e179da07e8cc098bcb5063927164f138adf647))



## [0.1.46](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.45...v0.1.46) (2026-09-13)


### Bug Fixes

* **feeds:** serve standard sorts from a complete preloaded page ([#116](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/116)) ([8b35e6d](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/8b35e6de19dcf501fa229291dd6c2eb3895f2c78))



## [0.1.45](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.44...v0.1.45) (2026-09-09)


### Bug Fixes

* **test:** rename challenge exclude role to roles for pkc-js 0.0.101 ([1afe115](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/1afe1150a7e935543bb54aff0ab9477b44c61084))



## [0.1.44](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.43...v0.1.44) (2026-09-03)


### Bug Fixes

* **deps:** patch Dependabot alerts [skip github-alerts] [skip ci] ([9854f45](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/9854f45a757f1acc050d0bbcef6d96744a62cef3))
* **deps:** update browserslist [skip github-alerts] [skip ci] ([57bef08](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/57bef08c185a097823c9925788df9ae74b98ab48))
* **feeds:** apply optimistic account votes to feed vote counts ([#114](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/114)) ([a081cfb](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/a081cfb72230ebd43e62a70f6ecf9c813dbb0195))


### Features

* **votes:** add abandonPublish to usePublishVote ([#112](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/112)) ([036c44f](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/036c44fcfc682519a5883103a18be0fe46efceba))



## [0.1.43](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.42...v0.1.43) (2026-08-29)


### Bug Fixes

* **comments:** preserve published author identity ([#109](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/109)) ([a3bb5c6](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/a3bb5c697f38eec45e4629ddebe7d5d11456036d))



## [0.1.42](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.41...v0.1.42) (2026-08-28)


### Features

* **accounts:** add saved comment support ([#106](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/106)) ([661d720](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/661d72031cc39076b2263013160ad17c5fed6f9d))



## [0.1.41](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.40...v0.1.41) (2026-08-26)


### Bug Fixes

* **deps:** replace deprecated pkc-js release ([#105](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/105)) ([c4814bd](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/c4814bd97bed17d4cc1139f5575d98bf2b0f81eb))



## [0.1.40](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.39...v0.1.40) (2026-08-23)


### Bug Fixes

* **deps:** upgrade pkc-js to 0.1.0 ([cbd8c9e](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/cbd8c9e69047f7182208b2f9a42f341ef3222ed5))
* **stores:** ignore retriable community errors while loading wordfilter challenge config ([#99](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/99)) ([515e0db](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/515e0db72793569b71f7af868fafd5e640980340)), closes [#92](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/92)
* **stores:** stop publishComment/publishVote auto-retry on terminal challenge verification errors ([#100](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/100)) ([a17240a](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/a17240ae2a858c314ec6168a19bc6c69f776c250)), closes [#93](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/93)
* **stores:** support prefixed wordfilter/v1 field paths across all publication types ([#101](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/101)) ([fcfebed](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/fcfebed025a135a30992023461263fb9f34ee0e4)), closes [#98](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/98)



## [0.1.39](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.38...v0.1.39) (2026-08-21)


### Features

* **hooks:** add wordfilters and custom page sorts ([#91](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/91)) ([086fde9](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/086fde9b5a4c621fe7e6e9124270958cc59c4b35))



## [0.1.38](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.37...v0.1.38) (2026-08-20)


### Features

* **crossposts:** add shared crosspost hooks ([#87](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/87)) ([0e23f43](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/0e23f431d82acff683923969e37629a92ea9bbe6))



## [0.1.37](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.36...v0.1.37) (2026-08-15)


### Bug Fixes

* **deps:** upgrade pkc-js and release 0.1.37 ([#85](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/85)) ([5ab1068](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/5ab10685d85be2674b1f52feda76369c35f6fc80))



## [0.1.36](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.35...v0.1.36) (2026-08-08)


### Bug Fixes

* **accounts:** default account names to author short address ([aba1738](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/aba1738fbd1fcf7b1e406b60d41f12c826bb30c4))



## [0.1.35](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.34...v0.1.35) (2026-08-07)


### Bug Fixes

* **accounts:** default web clients to browser p2p ([f8269ef](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/f8269efe68dedca7e0e7cc91421c86f8737f815f))



## [0.1.34](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.33...v0.1.34) (2026-08-07)


### Features

* **actions:** expose pending comment before persistence ([#82](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/82)) ([a0bb1b7](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/a0bb1b71a7bd7db288755918621aea107e1c5c82))



## [0.1.33](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.32...v0.1.33) (2026-07-29)


### Bug Fixes

* **accounts:** speed up account backup imports ([#80](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/80)) ([036aace](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/036aace0bc60551c99f185dc4c2e0d3a747029a0))



## [0.1.32](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.31...v0.1.32) (2026-07-24)


### Bug Fixes

* **replies:** keep published replies during propagation ([#78](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/78)) ([2522732](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/2522732dc0bb2f41562903fa74d1e2e3e3cd391e))



## [0.1.31](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.30...v0.1.31) (2026-07-23)


### Bug Fixes

* **comments:** show vote counts optimistically ([#75](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/75)) ([cca63b2](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/cca63b2a6d318a985fa24844d55925f11a615a28))


### Features

* **communities:** expose sync lifecycle state ([#73](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/73)) ([448ab3b](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/448ab3b93793daae1fe591a139d3d9813d88d0e5))



## [0.1.29](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.28...v0.1.29) (2026-07-14)



## [0.1.26](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.25...v0.1.26) (2026-06-29)



## [0.1.25](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.24...v0.1.25) (2026-06-28)


### Bug Fixes

* **feeds:** replay queued feed recalculations ([0350baa](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/0350baaff9ce739ae80bbda4a8e64439ec75e014))



## [0.1.24](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.23...v0.1.24) (2026-06-28)



## [0.1.23](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.22...v0.1.23) (2026-06-27)



## [0.1.22](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.21...v0.1.22) (2026-06-25)



## [0.1.21](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.20...v0.1.21) (2026-06-24)


### Bug Fixes

* **accounts:** handle empty account comment lookups ([#65](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/65)) ([eb1bd79](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/eb1bd797180c620eed611cffd879abdb5c793578))



## [0.1.20](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.19...v0.1.20) (2026-06-24)


### Bug Fixes

* **accounts:** enrich local account comment authors ([cac2376](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/cac237656b25ac5611fa861528845463f761998d))



## [0.1.19](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.18...v0.1.19) (2026-06-18)


### Bug Fixes

* resolve community name lookups ([ffef83c](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/ffef83cc7b27a59fca4b0788732ff0bfc213496e))



## [0.1.18](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.17...v0.1.18) (2026-06-15)



## [0.1.17](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.16...v0.1.17) (2026-06-12)


### Bug Fixes

* **actions:** adapt challenge answers for pkc-js ([20d89f0](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/20d89f07363f54c38b83e0f9425bd77174854f9f))
* **deps:** upgrade pkc-js and kubo ([9cb56c2](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/9cb56c298fbf02bde4ef1a881eee60687ae2a1dd))



## [0.1.16](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.15...v0.1.16) (2026-06-07)


### Bug Fixes

* **accounts:** preserve comment moderation author edits ([#63](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/63)) ([722b244](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/722b2446277868597ea0cc6875d92919d42a4d21))
* **deps:** resolve dependabot alerts ([e92ae1c](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/e92ae1ca08bf3624f38f0e49890d72eabd318da7))



## [0.1.15](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.14...v0.1.15) (2026-06-07)


### Bug Fixes

* **comments:** continue sparse comment updates before stopping ([#61](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/61)) ([0d20b32](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/0d20b32ad90a2e0e09936a3e24dd8722c079037b))


### Features

* **actions:** add community export hook ([#62](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/62)) ([f6a9616](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/f6a961665b10fbadc9bb3b94917b45df6aafdc77))



## [0.1.14](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.13...v0.1.14) (2026-06-04)


### Bug Fixes

* **accounts:** preserve challenge comment updates ([#60](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/60)) ([73022ef](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/73022ef34db7e4020a023c22f7d2bbd1c7fed0fe))



## [0.1.13](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.12...v0.1.13) (2026-05-27)


### Bug Fixes

* **communities:** suppress retriable load errors ([33c3dc1](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/33c3dc1f870f56728e496906b0b2e60ce98128c2))



## [0.1.12](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.11...v0.1.12) (2026-05-26)


### Bug Fixes

* **communities:** ignore stale community errors ([#58](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/58)) ([a37c79e](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/a37c79e6ebae303ac723aa377a801fa3f6d5c745))
* **communities:** refresh active communities periodically ([b6a3e98](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/b6a3e98e13dcacc571a535990c4edd86e4e8e9f9))



## [0.1.11](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.10...v0.1.11) (2026-05-20)



## [0.1.10](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.9...v0.1.10) (2026-05-15)


### Bug Fixes

* **deps:** upgrade pkc-js to 0.0.30 ([9942a82](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/9942a82def8330e49a8252653a7bc16abd6819a4))



## [0.1.7](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.6...v0.1.7) (2026-05-06)


### Bug Fixes

* **comments:** pass community identity to pkc comments ([8db8b8c](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/8db8b8c033e3d4c39e5a17e069405560014826fa))



## [0.1.6](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.5...v0.1.6) (2026-05-05)


### Bug Fixes

* **deps:** resolve axios dependabot alerts ([f05eac0](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/f05eac02887067fe1413d39aa7fbe21b593c01aa))
* **deps:** resolve dependabot alerts ([805ac34](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/805ac34b43cbf139c2ff8d479450a45338070ec9))
* **replies:** keep newly published account replies visible ([96ab074](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/96ab074a85222b838cc71c8c091aae2ece6039da))
* **tests:** stop account hook suite OOM ([1e217d6](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/1e217d6a11008cdd25b83ed0ef2d3e7d5c95e537))



## [0.1.5](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.4...v0.1.5) (2026-05-02)


### Bug Fixes

* **ci:** fetch tags for release notes ([6d22e9f](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/6d22e9f154621124757aef393dd8717657042c0a))
* **replies:** hide purged account replies ([570a5f2](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/570a5f24dbbb370c6d2ced6a2f6aff8fcfb053e2))



## [0.1.4](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.3...v0.1.4) (2026-04-30)


### Bug Fixes

* **ci:** create GitHub release after publish ([26562d5](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/26562d5100e7108ba4c505df99d4aaed4594d4fb))
* **stores:** dedupe pending comments after approval ([1fe46f7](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/1fe46f7279a2d758dca30f0117fff62a2ab44a46))



## [0.1.3](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/v0.1.2...v0.1.3) (2026-04-29)


### Bug Fixes

* **accounts:** use explicit RPC fallbacks for ETH defaults ([b0c9907](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/b0c9907ae50139434ba86adf151b3d90de093d2c))



## [0.1.2](https://github.com/bitsocialnet/bitsocial-react-hooks/compare/d95bed5a75b832fbbfc980b34ead43d8e6848fba...v0.1.2) (2026-04-20)


### Bug Fixes

* **accounts-store:** add fetching link dimensions state ([15cf17f](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/15cf17f29a56334024e09c3a05b60e513df30d59))
* **accounts-store:** add fetching link dimensions state ([f226408](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/f226408dc7ef44d442c0341fdba3834068e8030f))
* **accounts-store:** dont mutate subscriptions array ([a3088a3](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/a3088a3a1605aee31fbc6539e5bcb115116a80cf))
* **accounts-store:** instantly return account comment index from usePublishComment ([3e16386](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/3e1638684a157191e41eb3251232c4570835b4ec))
* **accounts-store:** only fetch 10 comment updates on init, it slows down fetching comments/subs ([e45f527](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/e45f52713d3ca1cb6831cb40525d4d30129a35d2))
* **accounts-store:** subscribe and block actions add to db async, so feedback is more instant ([d551fd5](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/d551fd58ac5e048d240954993792fe3e7325a3b5))
* **accounts-store:** validate replies notifications properly ([9e7b06b](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/9e7b06b846b514b11c66c704a71ee8da9ddce296))
* **accounts:** address account history review regressions ([fbe9c3d](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/fbe9c3d37853ceb360cbe1c560ccc6690a1716f6))
* **accounts:** address final account history review findings ([7feb65d](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/7feb65d5f351c4a231f3cc9f34e7c6710b6f7cc2))
* **accounts:** align pending comment failure state with plebbit-js ([#48](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/48)) ([a9f7111](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/a9f71118667184095b064d54f2d427636acfb049))
* **accounts:** compact legacy stored account comments ([#44](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/44)) ([5f90193](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/5f90193153cb7d0d1be5105e6cb45e8a8bb35300))
* **accounts:** deeply compact stored account comments ([#46](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/46)) ([f2f8b4c](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/f2f8b4cc82fad6d07aa8f3c0d22f42fa5e1046fb))
* **accounts:** defer moderation rollback until edit is stored ([b59b8a0](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/b59b8a07aa47a3501e052f548fa7f69105040c82))
* **accounts:** optimistically remove pending comment on abandon delete ([bde1501](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/bde1501c703ae474c6de3b46cd05511fd3d8900e))
* **accounts:** preserve legacy publication field names ([#29](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/29)) ([dc23dca](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/dc23dca88055c13a52f6ee6106a25cc64f105210))
* **accounts:** roll back failed optimistic comment edits ([#34](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/34)) ([45aa5f6](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/45aa5f6baa8bc7be7348bec45f941a93e3535743))
* **accounts:** rollback terminal comment edit challenge failures ([#35](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/35)) ([d8af0ad](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/d8af0adffb8d4debe0a20b8805667093c77f3fad)), closes [#33](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/33)
* **accounts:** simplify account history query naming ([38a67e3](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/38a67e349a7346393b2cb4946676663c6804f023))
* **accounts:** stabilize account history e2e paths ([b9705b6](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/b9705b65e959b0bedba21dbb8a0c340c183f069e))
* **accounts:** start comment moderation publish earlier ([10ef375](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/10ef375402a4009685906386f939cf019d9f9550))
* **accounts:** stop auto-generating sol wallets ([2eab3dc](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/2eab3dce70703e65f324db1834f8fd1ebf8b5b6c)), closes [#20](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/20)
* **accounts:** stop stale moderation edits from sticking ([f8af7b6](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/f8af7b652dc924b4392105cc4166ab01486bd79f))
* **accounts:** switch default eth rpc to publicnode ([85d3ee4](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/85d3ee498d33080c223e5dde0ce011145a58e7f7))
* **actions:** add exports and test ([b298a50](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/b298a505f49b4db103aaffd258195d2df9a07ab5))
* **actions:** ignore stale usePublishComment updates after abandon ([cb0ad7e](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/cb0ad7ecb2735c98ccd5764c0901aae6ebf16b16))
* **actions:** implement usePublishCommentModeration ([1a8a5c1](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/1a8a5c1074c581bf0f2aa9832195d79e5e48bf56))
* address community refactor follow-up bugs ([#24](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/24)) ([1c38324](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/1c383246951879a56a4870a205003d5ddf06cbc2)), closes [#22](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/22)
* **authors-comments-store:** scrolling comments stalls sometimes ([173b214](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/173b21424bf38ff389cec9cb47620784888ef194))
* **authors-comments:** tolerate React 19 batching off-by-one in discover lastCommentCid test ([20676f8](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/20676f8e80993d974eb11b86b1f4dac0a5854cfd))
* **authors:** align author name resolution with pkc-js ([#53](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/53)) ([3294f39](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/3294f391958b68804b444555f9883106081d8c94))
* **authors:** support .bso author address resolution ([35da119](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/35da11928797495073ae52bede4df62c72e6872b)), closes [#21](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/21)
* **authors:** undefined useAuthorAddress with argument accountComment before challenge verification ([6ec824e](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/6ec824eaadb7dacc024b7fc74d2a97174075647c))
* **build:** remove consumer patch requirements ([#50](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/50)) ([cd76e12](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/cd76e12f362fbe6bd27c8f688ef4bec2838efb92))
* **build:** support TypeScript 6 compiler checks ([29cd3e6](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/29cd3e6f58a0188dbed6db75840f0689df630cd1))
* **chain:** auto generated wallets had timestamps in ms, not seconds ([24f2373](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/24f2373f9f8cfadadac58e2afa027637b670b879))
* **ci:** align browser e2e pkc options ([b29ca70](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/b29ca70187535e6f0f81c27d38337a8f07a51c3c))
* **ci:** avoid husky during yarn install ([a3c2184](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/a3c218401f36262e706a64a7dbaef010e605e653))
* **ci:** disable husky during yarn install to prevent git dependency postinstall failure ([9dd99f7](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/9dd99f7fb062ae709afcec6afc39f864b8e1e63b))
* **ci:** drop legacy yarn install flags ([5921bde](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/5921bded2f869ba9f6cd983a4ee7e346dd0f8dfc))
* **ci:** push dist auto-commit from branch instead of detached HEAD ([57a3921](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/57a39219cdf3db1cbc310836290ecf9b18becf72))
* **ci:** reduce e2e debug output ([ce7eeb1](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/ce7eeb11bab3475b7ebbd71b0f55adb34312ae50))
* **ci:** remove setup-node yarn cache ([ec3a133](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/ec3a1336f852f82cebb5cf2678a11fe8a5e18b21))
* **ci:** replace tsgo with tsc in type-check script ([5b2144d](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/5b2144d0ba9b8df380280b7bdc828ba5c6b5232e))
* **ci:** retry yarn install with cache clean on corrupt tar extraction ([434bec2](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/434bec2fd4ef4d4bd183900d555dea6800e2a0de))
* **ci:** skip non-e2e build scripts during checks install ([c7f18d9](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/c7f18d94380a572a985d919d5949dc372aee18ab))
* **ci:** use --network-concurrency 1 to avoid yarn v1 parallel tar extraction race ([2073797](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/2073797468bbeef8c813b060f7162a49e9f2b943))
* **comments:** address PR 31 review follow-ups ([#32](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/32)) ([0b0d635](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/0b0d6359520abebbd1116dfeafabd270b773342f))
* **comments:** new comments shouldnt show updating state for 5 minutes ([1691bdf](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/1691bdfb087da23e8c14592500788b3f099782b2))
* **comments:** plebbit.createComment throws adds useComment().error ([8ff7aba](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/8ff7aba2a1133d1de80775de7370a36a497abce7))
* **comments:** resolve pending mod-queue comments without updatedAt in useComment path ([7236fc4](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/7236fc422d09189862cd9ffeb0417d07b73c6893)), closes [#8](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/8)
* **communities:** unwrap stats cid content ([#51](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/51)) ([39d4d7a](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/39d4d7ab99b991ce21815b5718ee5c5c89eee111))
* correct property exclusion in useEditedComment comparison logic ([f1c6af5](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/f1c6af5b1d8de111bb79d2c782d9142d9c5fd644))
* **deps:** patch minimatch security override ([3264934](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/3264934d5815b362ba583da11279a9af3f38e87d))
* **deps:** remediate dependabot alerts via ethers upgrade and transitive resolutions ([ecf5c6e](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/ecf5c6e67b6c78f0bb68d1d8a5de135d1cce4244))
* **deps:** resolve Dependabot alerts for protobufjs and follow-redirects ([3b993b6](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/3b993b6a92a50b7ae17e109d4844bf0be9b611ae))
* **deps:** resolve dependabot transitive vulnerabilities ([8403967](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/84039678ddab805c4a9be7b4c627ba9f927967fd))
* **deps:** resolve lodash dependabot alerts ([6db0e8e](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/6db0e8e3e1186e92c0590cee9d9bf319af436f22))
* **e2e:** add auto-cleanup to custom renderHook to prevent root leaks ([fe274a6](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/fe274a675b8086bb97624152a862c60ed3c6c7aa))
* **e2e:** bypass RTL auto-cleanup by managing React root directly ([f7bf6e5](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/f7bf6e54aa9386f874b238d9ef72e1c6ce6a59a5))
* **e2e:** migrate vitest-e2e config to Vitest 4 browser provider API ([23907ff](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/23907ff4bdb26743b426705a2f6db84506eb07dc))
* **e2e:** test comment validation directly via commentIsValid ([00743c4](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/00743c41a0cbbb88d29dccf21f45b69c16b8850c))
* **e2e:** unmount beforeEach root before creating new one in validate comments ([f1185c0](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/f1185c00e8102c5c8e5d7a19e7cd7828a14b688e))
* **e2e:** use custom renderHook in browser tests to avoid React 19 unmounted root error ([b541452](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/b5414520852cf65f4347d45238d75caddb574de2))
* **feed-stores:** hasMore is true when feed cache expires ([ec1dd54](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/ec1dd542d5b045f9a27eca54614212b0c6e0f458))
* **feeds:** crash when switching accounts ([c7450a9](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/c7450a9c1fed135375777406c4b821f9627c738f))
* **feeds:** evict approved posts from mod queue feeds ([b1682b1](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/b1682b1054bc818424658205f02e7a4ad6ef5600)), closes [#17](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/17)
* **feeds:** feeds fetch infinite pages when subplebbit.fetchedAt cache expires ([6606b68](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/6606b68420bf47d4fbd01470788d90a16b2c93c3))
* **feeds:** filter stale public posts out of pending approval feeds ([a1b77b2](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/a1b77b209692272fc50a3497d704c1135413c89e)), closes [#18](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/18)
* **feeds:** hot score needs Math.abs or negative score is ignored ([d41b6a2](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/d41b6a277dd487beb7a6bc48a7c655eff0285290))
* **feeds:** refresh subplebbit snapshots on feed reset ([b98fb82](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/b98fb823318491690734febaeabb9ddf1c2950dc)), closes [#19](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/19)
* filter API is now {filter: Function: key: string} ([bb91724](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/bb91724d01c49f87da5599c37799ad6a933ba780))
* fix subplebbit blocking issue ([e7c5031](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/e7c50315e70ac5e574e10c0fe20472c24f1ff195))
* harden hook error paths and cleanup leaks ([09fc6ea](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/09fc6ea47fcfc0ea3d8d01c6d2c85ac386002179))
* **hooks:** mirror moderation flags into commentModeration ([a16a1b5](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/a16a1b5c4af610a7bbf75716c942862c4424920f)), closes [#11](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/11)
* **lint:** resolve yarn lint issues ([ec7c43a](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/ec7c43a286225f9969b9700f2fe15f46481d513b))
* **mock-content:** use real private key ([590e168](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/590e1682e901f9de60eefbb3b3dc14655c0c065d))
* **moderation:** add live e2e coverage and sourcemaps ([dac0604](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/dac0604195cb85fa035aea8f64457666d5b10f04))
* **pkc-js:** normalize short address params ([60e02c2](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/60e02c2fed9629208123cd47663fb919fe663a7f))
* **plebbit-rpc:** add initial rpc settings state ([64b6451](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/64b64514de4814727dfa418d4e71d3cf293531c0))
* **plebbit-rpc:** update usePlebbitRpcSettings to new api ([375677c](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/375677c489f9d3f85b841e819b76c674f4d5b745))
* **replies store:** sync updated feeds with local reply deletions ([7f9318f](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/7f9318f235aec04590e2b936bde9e2a47695bdf1))
* **replies:** tolerate async page fetch timing in sort type best fallback test ([8438da0](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/8438da05be82c659ce3c05a086dc57b7cb5f7068))
* restore CI after address refactor follow-ups ([68e0289](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/68e0289739b0c17f40272fe9e7dd064697c01dc8))
* restore publication mock types for ci type-check ([231547e](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/231547ee864a0eada541aeb4a939522dc4f5d4b5))
* **states:** non chainproviders clients are showing as 'resolving-address' state ([edc5d85](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/edc5d85713f63281f0d1aaecabf89c8e35589046))
* **states:** show updating states when posts cache is expired ([9809e94](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/9809e948eff14428314c368404c43a98d51c7114))
* **subplebbits:** plebbit.createSubplebbit throws adds useSubplebbit().error ([6750688](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/675068878177771ee8233e68aa4d4a933fba82f9))
* **subplebbits:** update subplebbit stats on subplebbit change ([d24b67e](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/d24b67eccb765e833c5430b674e0342e2500e859))
* **subplebbit:** treat .eth and .bso subplebbit addresses as equivalent ([d56c73b](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/d56c73b10efaa0a12623cadd43c757cac204efd9)), closes [#12](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/12)
* **test:** prevent replies.test.ts cascade from prototype pollution and timing races ([ef9ce90](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/ef9ce907fc3a67a33cab1e938afef888a446d095)), closes [#5](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/5)
* **tests:** correct assignment-as-comparison, unused waitFor2, and mock restore bugs ([3a7f2fe](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/3a7f2fedd38d56aae57a7cc5b8b5cc79fdff13eb))
* **tests:** relax transient plebbit rpc state assertion ([f1ee69d](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/f1ee69ddbbef1e03b272512e18d3ef34c37f52c2))
* **test:** stabilize filtered multi-community feed assertion ([07bc14c](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/07bc14c0e47194c0d088f5cc3300def3a3dc9db7))
* **test:** stabilize initial hot feed assertion ([01344a4](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/01344a492bbfe422c7b2bdd51e52edfd7e29e37c))
* **tests:** wait for appended reply before asserting order ([aeb7e6b](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/aeb7e6b4858f188277e89b5dfe1f7afc412c2a09))
* **test:** use high custom ports for test IPFS nodes to avoid conflicts ([d0d8862](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/d0d8862b46b78c6211e50497953117cb05dfece8))
* **test:** wait for parent comment indexing before publishing reply ([3a300f9](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/3a300f9de17266c36293ebfb862251b4ff93437f))
* **test:** wait for updatedAt instead of timestamp for parent indexing ([aecf86f](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/aecf86f6ad6eb6bbfbd91cecfe690cea2906ac31))
* **types:** declare window defaults for account generator ([a08cb1a](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/a08cb1ad7313d27cffb7b8f0f2a6b395d23e76e4))
* **utils:** incorrect import ([b74cc63](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/b74cc63f9622fb4d0d52cb2e30c321d6aff955c2))


### Features

* **accounts-store:** add default sol chain provider ([c660709](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/c660709eaa602c4f70e9ac5a20ac1c6ee6b29a1e))
* **accounts-store:** generate eth and sol wallets based on the plebbit private key ([def94d0](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/def94d0addb936a869b0e24324105dbd496ea281))
* **accounts-store:** implement comment.linkHtmlTagName ([2edeb5c](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/2edeb5c20b274f717e28c2e4c4c0fd4e99a2a697))
* **accounts-store:** migrate account db ([450858c](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/450858c243d8c1191d444bd1571ef07dedb2f2fc))
* **accounts-store:** validate replies pages for notifications ([b97761f](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/b97761fcb33825063d3c3c8c72eb453e06b09514))
* **accounts:** add abandonPublish and hard-delete account comments ([fe5e5b7](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/fe5e5b786a7d1b87d06e6895753fb075028cf988)), closes [plebbit/plebbit-react-hooks#2](https://github.com/plebbit/plebbit-react-hooks/issues/2) [#7](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/7)
* **accounts:** dedupe equivalent .eth and .bso account subplebbits under canonical .bso key ([09967e8](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/09967e87cdf12c52e3be642d34bccc1123624a4d)), closes [#16](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/16)
* **account:** wire bso-resolver into pkc ([3138d4c](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/3138d4c1f35d72dc9de0ce4def38dd463d0c6a9f))
* add onlyIfCached to hooks to improve performance ([b01838c](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/b01838c5bd1fe904cb938a18ac8a5eb119a91b6b))
* **authors:** add .sol to useResolvedAuthorAddress ([0a3df5c](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/0a3df5c93f4b046c940b02219c13b75ae108fabe))
* **authors:** add setAuthorAvatarsWhitelistedTokenAddresses ([21dd181](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/21dd181a8afa71babcf2a4559d0dd45484b502bd))
* **chain:** validate wallet timestamp must be less than Date.now() / 1000 ([9e70b9a](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/9e70b9a91addd93c4f6a8a3796efa36adfd2635f))
* **comments:** add auto update controls and refresh ([#31](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/31)) ([15cf2df](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/15cf2df879f5ab4a9bc224c203504a864c962f9b))
* **comments:** implement useValidateComment ([b337c52](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/b337c520222c71409352aa07ef44b6924fec73ba))
* **comments:** useComment can use comment from replies pages ([f259741](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/f2597418aec9ac2be14cee3b9790ef7fa2f884e2))
* **feeds-store:** add validatePages: false ([9b11dd8](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/9b11dd888f319ad038a24c9b1da373858ce00417))
* **feeds-store:** if no next cid and no page cids, use preloaded page of any sort type ([5a24836](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/5a24836e0ce8e4a5a514184e6c4f45e85b394d3a))
* **feeds:** add old and best sort ([e5b30dc](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/e5b30dcd62f1f355bc3ce52555e7f71ea4cae06b))
* **feeds:** implement auto set correct time for topAll and controversialAll when newerThan is set ([4f33f77](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/4f33f772d94060072c65fbbd2b7ebacae8f59c06))
* **feeds:** implement useFeed modQueue pendingApproval ([5135645](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/51356455aae0420a855f3fd1f53c2bc589e4a3c3))
* **feeds:** implement useFeed().bufferedFeed ([7efd7f8](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/7efd7f888d0053b8e5ec385ded0d546046f90c0f))
* **feeds:** implement useFeed().reset() ([773df5a](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/773df5ad8d8477849e0effceaa57f7b1a28e1082))
* **feeds:** implement useFeed().updatedFeeds ([f9c08b0](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/f9c08b0dcf5a234f1755ea6cfd9a612f9502a733))
* **feeds:** implement useFeed({accountComments}) ([7064e8f](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/7064e8f84d54ab7be573023c753b70e737ff9e3b))
* **feeds:** implement useFeed({newerThan: seconds}) ([571861a](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/571861a1aaadc2eca9b3edc93444fbc33acbe084))
* **feeds:** implement useFeeds().subplebbitAddressesWithNewerPosts ([b32bdf6](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/b32bdf6a820bf68aac84423ffc4adec9d9ebaad3))
* **feeds:** support in-place time-window expansion ([e3526ef](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/e3526efd55678d1278cc882b2edbbaa0352be9f2))
* **hooks:** require explicit community objects ([#49](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/49)) ([c46ddc0](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/c46ddc05834d934c5c4fc849ba42d414d8174460))
* **mock:** add `purged` moderation field to mock and tests ([f813f94](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/f813f9480a203ea06d9bc44af98027dba789ba3f)), closes [#1](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/1)
* **plebbit-rpc:** implement usePlebbitRpcSettings ([ae28916](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/ae28916952b17625db64b40583fd9f7d7189f590))
* **protocol:** migrate hooks library to pkc-js ([153df23](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/153df23a533131f9e8942fadd12a6337694ff646))
* **replies-pages-store:** implement replies pages store ([d3d98f4](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/d3d98f4e5612983e38ccb465af59e4d87123d8a4))
* **replies-store:** if no nextCid, all replies are preloaded and use any sort type ([15782c2](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/15782c25a81cde42e7afd51452151926ce8e1b61))
* **replies-store:** implement replies-store ([b244273](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/b2442732d854a9df972fb67b93e82fdb10730d42))
* **replies:** add account comments to usereplies ([dc7f658](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/dc7f658d1518973eceeb0998d313a45be8ae1ce0))
* **replies:** add replies pages clients fetching state ([f071225](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/f071225bab8540bf6e993e5383999e87ff2e479b))
* **replies:** implement flat ([b5a387b](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/b5a387b6beb1dcfff8212f393790fa89df1a74d7))
* **replies:** implement useReplies().bufferedReplies ([e0d4213](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/e0d4213014ded7995e6b989628d91b4ec0851802))
* **replies:** implement useReplies().updatedReplies ([63dd2e8](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/63dd2e8dd0869ae464fc927ba36e95da399d415b))
* **replies:** implement useReplies({validateOptimistically}) ([5b6e22b](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/5b6e22b3ef0e3187bec8d9ee09d6f827d10145e8))
* **states:** useClientsStates gets comment and subplebbit updating states ([c341a25](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/c341a25f3f99186f1c4383f06c2f616ad0fc0999))
* **states:** useClientsStates when publishing ([ac21c96](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/ac21c96bb9b8fd302713d469190e8c3860aa62cb))
* **states:** useSubplebbitsStates ([84c7a42](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/84c7a426d7a3f802b1c2cbda89f8b89e34407e35))


### Performance Improvements

* **accounts-store:** use entries instead of keys ([42d6b15](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/42d6b15360601df4b16fa89e485890510a9b1dc8))
* **accounts:** slim account history storage and query hot paths ([4a85fbc](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/4a85fbce10afb957a9d292c57e70f8ea2f741645))
* **ci:** parallelize e2e suites and inline dist publish in main workflow ([6d40eec](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/6d40eecf2e514bdd6d98f5b67f1c2992f3f2a8d0)), closes [#6](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/6)
* **feeds-store:** dont use subplebbit relative sorting anymore as it gives bad feed results ([b8201c9](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/b8201c924e57285c33080f1b8f36e3032d8987f1))
* **feeds:** expire subplebbits cache 1h after fetch (for feeds only) ([f7c87b0](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/f7c87b00bb7be6cdab77d63e40e7f73aacce1a8b))
* **feeds:** optimize buffered feeds that dont change ([1acd1fd](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/1acd1fd8182b20d9f34306fc79088a3a3bc3e64d))
* improve perf ([7cb055e](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/7cb055e6c6b055708f85648ce9584ec0f9556614))
* **replies:** add cached-only mode to useReplies ([#37](https://github.com/bitsocialnet/bitsocial-react-hooks/issues/37)) ([125df99](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/125df993e522ac438f18b290911dc501cc79b125))


### Reverts

* Revert "update to rpcOptions instead of port" ([0ca7d53](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/0ca7d5306fe82cefee8c32fc9480cd429d961021))
* Revert "change plebbit data path to /tmp for electron. May eliminate SQLite IO errors" ([bcf1a94](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/bcf1a94e01376996f25a5be5a901c9e8071df97e))
* Revert "use latest signer schema" ([26690be](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/26690bebda858bdb8111eab786dd1cd06563099c))
* Revert "update plebbit-js" ([a4c63e3](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/a4c63e37cf0e5f5fdeedd1f34de6d0fe26a9dfd0))
* Revert "fix undefined plebbit.dataPath before setAccount" ([d95bed5](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/d95bed5a75b832fbbfc980b34ead43d8e6848fba))
* dont use real signer for mock content, didnt work ([629c2f2](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/629c2f2a6f76129eb51e7e66b82517d1aaee2458))
* not necessary to mock ens ([ba1dc84](https://github.com/bitsocialnet/bitsocial-react-hooks/commit/ba1dc849341232de72e80f2b6406aa6dfc73538c))


### BREAKING CHANGES

* useFeed({filter}) and useAuthorComments({filter}) are now {filter: Function, key:
string}



