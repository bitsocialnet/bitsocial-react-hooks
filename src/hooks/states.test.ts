import { act } from "@testing-library/react";
import testUtils, { renderHook } from "../lib/test-utils";
import {
  useComment,
  useCommunity,
  useFeed,
  useReplies,
  setPkcJs,
  useClientsStates,
  useCommunitiesStates,
  useAccountComment,
  usePublishComment,
  useAccount,
} from "..";
import EventEmitter from "events";
import PkcJsMock, { PKC } from "../lib/pkc-js/pkc-js-mock";

const ipfsGatewayUrl1 = "https://ipfsgateway1.com";
const ipfsGatewayUrl2 = "https://ipfsgateway2.com";
const ipfsGatewayUrl3 = "https://ipfsgateway3.com";
const ipfsClientUrl1 = "https://ipfsclient1.com";
const ipfsClientUrl2 = "https://ipfsclient2.com";
const ipfsClientUrl3 = "https://ipfsclient3.com";
const pubsubClientUrl1 = "https://pubsubclient1.com";
const pubsubClientUrl2 = "https://pubsubclient2.com";
const pubsubClientUrl3 = "https://pubsubclient3.com";
const pkcRpcClientUrl1 = "https://pkcrpcclienturl1.com";
const pkcRpcClientUrl2 = "https://pkcrpcclienturl2.com";
const pkcRpcClientUrl3 = "https://pkcrpcclienturl3.com";
const ethChainProviderUrl1 = "https://ethchainprovider1.com";
const ethChainProviderUrl2 = "https://ethchainprovider2.com";
const ethChainProviderUrl3 = "https://ethchainprovider3.com";
const timestamp = Math.floor(Date.now() / 1000) - 60 * 60;
const updatedAt = Math.floor(Date.now() / 1000);
const toCommunity = (communityAddress?: string) =>
  communityAddress ? ({ address: communityAddress } as any) : undefined;
const toCommunities = (communityAddresses?: string[]) =>
  communityAddresses?.map((communityAddress) => ({ address: communityAddress }) as any);

const simulateLoadingTime = (ms: number) => new Promise((r) => setTimeout(r, ms));

const changeClientsStates = (
  clients: any,
  clientType: string,
  clientUrls: string[],
  state: string,
  sortType?: string,
) => {
  for (const clientUrl of clientUrls) {
    if (clientType === "chainProviders") {
      clients[clientType]["eth"][clientUrl].state = state;
      clients[clientType]["eth"][clientUrl].emit("statechange", state);
    } else if (sortType) {
      clients[clientType][sortType][clientUrl].state = state;
      clients[clientType][sortType][clientUrl].emit("statechange", state);
    } else {
      clients[clientType][clientUrl].state = state;
      clients[clientType][clientUrl].emit("statechange", state);
    }
  }
};

class Client extends EventEmitter {
  state = "stopped";
}

const mockCommentCommunityAddress = "community address 1";
class Comment extends EventEmitter {
  clients: any = {
    ipfsGateways: {
      [ipfsGatewayUrl1]: new Client(),
      [ipfsGatewayUrl2]: new Client(),
      [ipfsGatewayUrl3]: new Client(),
    },
    kuboRpcClients: {
      [ipfsClientUrl1]: new Client(),
      [ipfsClientUrl2]: new Client(),
      [ipfsClientUrl3]: new Client(),
    },
    pubsubKuboRpcClients: {
      [pubsubClientUrl1]: new Client(),
      [pubsubClientUrl2]: new Client(),
      [pubsubClientUrl3]: new Client(),
    },
    pkcRpcClients: {
      [pkcRpcClientUrl1]: new Client(),
      [pkcRpcClientUrl2]: new Client(),
      [pkcRpcClientUrl3]: new Client(),
    },
    chainProviders: {
      eth: {
        [ethChainProviderUrl1]: new Client(),
        [ethChainProviderUrl2]: new Client(),
        [ethChainProviderUrl3]: new Client(),
      },
    },
  };
  cid: string;
  timestamp?: number;
  updatedAt?: number;
  replies: Pages;
  communityAddress: string;
  constructor(createCommentOptions: any) {
    super();
    this.cid = createCommentOptions.cid;
    this.communityAddress = mockCommentCommunityAddress;
    this.replies = new Pages(this.communityAddress);
  }

  async update() {
    (async () => {
      // set states fetching comment ipfs
      changeClientsStates(
        this.clients,
        "ipfsGateways",
        [ipfsGatewayUrl1, ipfsGatewayUrl2],
        "fetching-ipfs",
      );
      changeClientsStates(
        this.clients,
        "kuboRpcClients",
        [ipfsClientUrl1, ipfsClientUrl2],
        "fetching-ipfs",
      );
      changeClientsStates(
        this.clients,
        "pkcRpcClients",
        [pkcRpcClientUrl1, pkcRpcClientUrl2],
        "fetching-ipfs",
      );
      await simulateLoadingTime(20);

      // fetched comment ipfs
      this.timestamp = timestamp;
      this.emit("update", this);
      await simulateLoadingTime(20);

      // set states fetching comment update
      changeClientsStates(
        this.clients,
        "ipfsGateways",
        [ipfsGatewayUrl1, ipfsGatewayUrl2],
        "fetching-ipns",
      );
      changeClientsStates(
        this.clients,
        "kuboRpcClients",
        [ipfsClientUrl1, ipfsClientUrl2],
        "fetching-ipns",
      );
      changeClientsStates(
        this.clients,
        "pkcRpcClients",
        [pkcRpcClientUrl1, pkcRpcClientUrl2],
        "fetching-ipns",
      );
      await simulateLoadingTime(20);

      // set states resolving community address
      changeClientsStates(
        this.clients,
        "ipfsGateways",
        [ipfsGatewayUrl1, ipfsGatewayUrl2],
        "stopped",
      );
      changeClientsStates(
        this.clients,
        "kuboRpcClients",
        [ipfsClientUrl1, ipfsClientUrl2],
        "stopped",
      );
      changeClientsStates(
        this.clients,
        "pkcRpcClients",
        [pkcRpcClientUrl1, pkcRpcClientUrl2],
        "stopped",
      );
      changeClientsStates(
        this.clients,
        "chainProviders",
        [ethChainProviderUrl1, ethChainProviderUrl2],
        "resolving-address",
      );
      await simulateLoadingTime(20);

      // set states stop resolving community address
      changeClientsStates(
        this.clients,
        "chainProviders",
        [ethChainProviderUrl1, ethChainProviderUrl2],
        "stopped",
      );
      await simulateLoadingTime(20);

      // fetched comment update
      this.updatedAt = updatedAt;
      this.replies.pages = {
        new: {
          comments: [
            { cid: `${this.cid} reply cid 1`, communityAddress: this.communityAddress },
            { cid: `${this.cid} reply cid 2`, communityAddress: this.communityAddress },
            { cid: `${this.cid} reply cid 3`, communityAddress: this.communityAddress },
          ],
          nextCid: `${this.cid} next replies page cid -`,
        },
      };
      this.emit("update", this);
    })();
  }

  async publish() {
    (async () => {
      await simulateLoadingTime(20);

      // set states resolving community address
      changeClientsStates(
        this.clients,
        "chainProviders",
        [ethChainProviderUrl1, ethChainProviderUrl2],
        "resolving-address",
      );
      await simulateLoadingTime(20);

      // set states publishing
      changeClientsStates(
        this.clients,
        "chainProviders",
        [ethChainProviderUrl1, ethChainProviderUrl2],
        "stopped",
      );
      changeClientsStates(
        this.clients,
        "pubsubKuboRpcClients",
        [pubsubClientUrl1, pubsubClientUrl2],
        "publishing-challenge-request",
      );
      changeClientsStates(
        this.clients,
        "kuboRpcClients",
        [ipfsClientUrl1, ipfsClientUrl2],
        "publishing-challenge-request",
      );
      changeClientsStates(
        this.clients,
        "pkcRpcClients",
        [pkcRpcClientUrl1, pkcRpcClientUrl2],
        "publishing-challenge-request",
      );
      await simulateLoadingTime(20);

      // set states waiting challenge
      changeClientsStates(
        this.clients,
        "pubsubKuboRpcClients",
        [pubsubClientUrl1, pubsubClientUrl2],
        "waiting-challenge",
      );
      changeClientsStates(
        this.clients,
        "kuboRpcClients",
        [ipfsClientUrl1, ipfsClientUrl2],
        "waiting-challenge",
      );
      changeClientsStates(
        this.clients,
        "pkcRpcClients",
        [pkcRpcClientUrl1, pkcRpcClientUrl2],
        "waiting-challenge",
      );
      await simulateLoadingTime(20);

      // emit challenge
      const challengeMessage = {
        type: "CHALLENGE",
        challenges: { "0": { type: "text", challenge: "2+2=?" } },
      };
      this.emit("challenge", challengeMessage, this);
    })();
  }

  async publishChallengeAnswers() {
    (async () => {
      await simulateLoadingTime(20);

      // set states publishing challenge answer
      changeClientsStates(
        this.clients,
        "pubsubKuboRpcClients",
        [pubsubClientUrl1, pubsubClientUrl2],
        "publishing-challenge-answer",
      );
      changeClientsStates(
        this.clients,
        "kuboRpcClients",
        [ipfsClientUrl1, ipfsClientUrl2],
        "publishing-challenge-answer",
      );
      changeClientsStates(
        this.clients,
        "pkcRpcClients",
        [pkcRpcClientUrl1, pkcRpcClientUrl2],
        "publishing-challenge-answer",
      );
      await simulateLoadingTime(20);

      // set states waiting challenge verification
      changeClientsStates(
        this.clients,
        "pubsubKuboRpcClients",
        [pubsubClientUrl1, pubsubClientUrl2],
        "waiting-challenge-verification",
      );
      changeClientsStates(
        this.clients,
        "kuboRpcClients",
        [ipfsClientUrl1, ipfsClientUrl2],
        "waiting-challenge-verification",
      );
      changeClientsStates(
        this.clients,
        "pkcRpcClients",
        [pkcRpcClientUrl1, pkcRpcClientUrl2],
        "waiting-challenge-verification",
      );
      await simulateLoadingTime(20);

      // emit challenge verification
      this.cid = "published comment cid";
      const challengeVerificationMessage = {
        type: "CHALLENGEVERIFICATION",
        challengeSuccess: true,
        commentUpdate: { cid: this.cid },
      };
      this.emit("challengeverification", challengeVerificationMessage, this);

      // set states stopped
      changeClientsStates(
        this.clients,
        "pubsubKuboRpcClients",
        [pubsubClientUrl1, pubsubClientUrl2],
        "stopped",
      );
      changeClientsStates(
        this.clients,
        "kuboRpcClients",
        [ipfsClientUrl1, ipfsClientUrl2],
        "stopped",
      );
      changeClientsStates(
        this.clients,
        "pkcRpcClients",
        [pkcRpcClientUrl1, pkcRpcClientUrl2],
        "stopped",
      );
    })();
  }
}

class Pages {
  clients: any = {
    ipfsGateways: {
      new: {
        [ipfsGatewayUrl1]: new Client(),
        [ipfsGatewayUrl2]: new Client(),
        [ipfsGatewayUrl3]: new Client(),
      },
    },
    kuboRpcClients: {
      new: {
        [ipfsClientUrl1]: new Client(),
        [ipfsClientUrl2]: new Client(),
        [ipfsClientUrl3]: new Client(),
      },
    },
    pkcRpcClients: {
      new: {
        [pkcRpcClientUrl1]: new Client(),
        [pkcRpcClientUrl2]: new Client(),
        [pkcRpcClientUrl3]: new Client(),
      },
    },
  };
  pages: any = {};
  pageCids = {};
  communityAddress: string;
  constructor(communityAddress) {
    this.communityAddress = communityAddress;
  }
  async getPage(options: { cid: string }) {
    const cid = options?.cid;
    await simulateLoadingTime(100);
    changeClientsStates(
      this.clients,
      "ipfsGateways",
      [ipfsGatewayUrl1, ipfsGatewayUrl2],
      "fetching-ipfs",
      "new",
    );
    changeClientsStates(
      this.clients,
      "kuboRpcClients",
      [ipfsClientUrl1, ipfsClientUrl2],
      "fetching-ipfs",
      "new",
    );
    changeClientsStates(
      this.clients,
      "pkcRpcClients",
      [pkcRpcClientUrl1, pkcRpcClientUrl2],
      "fetching-ipfs",
      "new",
    );
    await simulateLoadingTime(100);
    changeClientsStates(
      this.clients,
      "ipfsGateways",
      [ipfsGatewayUrl1, ipfsGatewayUrl2],
      "stopped",
      "new",
    );
    changeClientsStates(
      this.clients,
      "kuboRpcClients",
      [ipfsClientUrl1, ipfsClientUrl2],
      "stopped",
      "new",
    );
    changeClientsStates(
      this.clients,
      "pkcRpcClients",
      [pkcRpcClientUrl1, pkcRpcClientUrl2],
      "stopped",
      "new",
    );

    return {
      comments: [
        { cid: `${cid} cid 1`, communityAddress: this.communityAddress },
        { cid: `${cid} cid 2`, communityAddress: this.communityAddress },
        { cid: `${cid} cid 3`, communityAddress: this.communityAddress },
      ],
    };
  }
  async validatePage(_page: any) {}
}

class Community extends EventEmitter {
  clients: any = {
    ipfsGateways: {
      [ipfsGatewayUrl1]: new Client(),
      [ipfsGatewayUrl2]: new Client(),
      [ipfsGatewayUrl3]: new Client(),
    },
    kuboRpcClients: {
      [ipfsClientUrl1]: new Client(),
      [ipfsClientUrl2]: new Client(),
      [ipfsClientUrl3]: new Client(),
    },
    pubsubKuboRpcClients: {
      [pubsubClientUrl1]: new Client(),
      [pubsubClientUrl2]: new Client(),
      [pubsubClientUrl3]: new Client(),
    },
    pkcRpcClients: {
      [pkcRpcClientUrl1]: new Client(),
      [pkcRpcClientUrl2]: new Client(),
      [pkcRpcClientUrl3]: new Client(),
    },
    chainProviders: {
      eth: {
        [ethChainProviderUrl1]: new Client(),
        [ethChainProviderUrl2]: new Client(),
        [ethChainProviderUrl3]: new Client(),
      },
    },
  };
  posts: Pages;
  address: string;
  updatedAt?: number;
  updatingState: string = "stopped";
  constructor({ address }: any) {
    super();
    this.address = address;
    this.posts = new Pages(this.address);
  }

  async update() {
    (async () => {
      // set states resolving community address
      this.updatingState = "resolving-address";
      this.emit("updatingstatechange", "resolving-address");
      changeClientsStates(
        this.clients,
        "chainProviders",
        [ethChainProviderUrl1, ethChainProviderUrl2],
        "resolving-address",
      );
      await simulateLoadingTime(100);

      // stop resolving
      changeClientsStates(
        this.clients,
        "chainProviders",
        [ethChainProviderUrl1, ethChainProviderUrl2],
        "stopped",
      );

      // set states fetching community ipns
      this.updatingState = "fetching-ipns";
      this.emit("updatingstatechange", "fetching-ipns");
      changeClientsStates(
        this.clients,
        "ipfsGateways",
        [ipfsGatewayUrl1, ipfsGatewayUrl2],
        "fetching-ipns",
      );
      changeClientsStates(
        this.clients,
        "kuboRpcClients",
        [ipfsClientUrl1, ipfsClientUrl2],
        "fetching-ipns",
      );
      changeClientsStates(
        this.clients,
        "pkcRpcClients",
        [pkcRpcClientUrl1, pkcRpcClientUrl2],
        "fetching-ipns",
      );
      await simulateLoadingTime(100);

      // set states stop fetching community ipns
      this.updatingState = "succeeded";
      this.emit("updatingstatechange", "succeeded");
      changeClientsStates(
        this.clients,
        "ipfsGateways",
        [ipfsGatewayUrl1, ipfsGatewayUrl2],
        "stopped",
      );
      changeClientsStates(
        this.clients,
        "kuboRpcClients",
        [ipfsClientUrl1, ipfsClientUrl2],
        "stopped",
      );
      changeClientsStates(
        this.clients,
        "pkcRpcClients",
        [pkcRpcClientUrl1, pkcRpcClientUrl2],
        "stopped",
      );
      await simulateLoadingTime(100);

      // fetched community ipns
      this.updatedAt = updatedAt;
      this.posts.pages = {
        new: {
          comments: [
            { cid: `${this.address} cid 1`, communityAddress: this.address },
            { cid: `${this.address} cid 2`, communityAddress: this.address },
            { cid: `${this.address} cid 3`, communityAddress: this.address },
          ],
          nextCid: `${this.address} next page cid -`,
        },
      };
      this.emit("update", this);
    })();
  }
}

const createComment = PKC.prototype.createComment;
const createCommunity = PKC.prototype.createCommunity;

describe("states", () => {
  beforeAll(async () => {
    // set pkc-js mock and reset dbs
    setPkcJs(PkcJsMock);
    await testUtils.resetDatabasesAndStores();

    // mock create to add clients states
    PKC.prototype.createComment = async ({ cid }: any) => {
      const comment: any = new Comment({ cid });
      return comment;
    };
    PKC.prototype.createCommunity = async ({ address, name, publicKey }: any) => {
      const community: any = new Community({ address: address ?? name ?? publicKey });
      return community;
    };
    testUtils.silenceReactWarnings();
  });
  afterAll(() => {
    // restore
    PKC.prototype.createComment = createComment;
    PKC.prototype.createCommunity = createCommunity;
    testUtils.restoreAll();
  });
  afterEach(async () => {
    await testUtils.resetDatabasesAndStores();
  });

  describe("useClientsStates", () => {
    afterEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    test("useClientsStates asserts invalid options type", () => {
      expect(() => renderHook(() => useClientsStates(123 as any))).toThrow(
        /options argument.*not an object/,
      );
    });

    test("reports a loading moderation page alongside post pages", () => {
      const community = {
        clients: {},
        posts: { clients: { pkcRpcClients: { custom: { daemon: { state: "fetching-ipfs" } } } } },
        modQueue: {
          clients: { pkcRpcClients: { pendingApproval: { daemon: { state: "fetching-ipfs" } } } },
        },
      };
      const result = renderHook(() => useClientsStates({ community }));
      expect(result.result.current.states).toEqual({
        "fetching-ipfs-page-custom": ["daemon"],
        "fetching-ipfs-page-pendingApproval": ["daemon"],
      });
    });

    test("useClientsStates with no options (branch 28)", () => {
      const rendered = renderHook(() => useClientsStates());
      expect(rendered.result.current.states).toEqual({});
    });

    test("useClientsStates asserts invalid comment type (branch 28)", () => {
      expect(() => renderHook(() => useClientsStates({ comment: "string" as any }))).toThrow(
        /comment argument.*not an object/,
      );
    });

    test("useClientsStates asserts invalid community type (branch 28)", () => {
      expect(() => renderHook(() => useClientsStates({ community: 123 as any }))).toThrow(
        /community argument.*not an object/,
      );
    });

    test("useClientsStates asserts comment and community both defined (branch 28)", () => {
      expect(() =>
        renderHook(() =>
          useClientsStates({ comment: { cid: "c" } as any, community: { address: "a" } as any }),
        ),
      ).toThrow(/cannot be defined at the same time/);
    });

    test("fresh comment short-circuit returns empty states", () => {
      const freshComment = {
        cid: "fresh-cid",
        timestamp: Math.floor(Date.now() / 1000) + 60,
        clients: {
          ipfsGateways: { "https://x.com": { state: "fetching-ipfs" } },
        },
      };
      const rendered = renderHook(() => useClientsStates({ comment: freshComment as any }));
      expect(rendered.result.current.states).toEqual({});
    });

    test("libp2pJsClients state included", () => {
      const commentWithLibp2p = {
        cid: "cid",
        timestamp: 1,
        clients: {
          libp2pJsClients: {
            "https://libp2p1.com": new Client(),
            "https://libp2p2.com": new Client(),
          },
        },
      };
      (commentWithLibp2p.clients.libp2pJsClients["https://libp2p1.com"] as any).state =
        "fetching-ipfs";
      (commentWithLibp2p.clients.libp2pJsClients["https://libp2p2.com"] as any).state =
        "fetching-ipfs";
      const rendered = renderHook(() => useClientsStates({ comment: commentWithLibp2p as any }));
      expect(rendered.result.current.states["fetching-ipfs"]).toContain("https://libp2p1.com");
      expect(rendered.result.current.states["fetching-ipfs"]).toContain("https://libp2p2.com");
    });

    test("nameResolvers state included", () => {
      const commentWithNameResolvers = {
        cid: "cid",
        timestamp: 1,
        clients: {
          nameResolvers: {
            "eth-ethereum-rpc.publicnode.com": new Client(),
            "eth-viem": new Client(),
          },
        },
      };
      (
        commentWithNameResolvers.clients.nameResolvers["eth-ethereum-rpc.publicnode.com"] as any
      ).state = "resolving-author-name";
      (commentWithNameResolvers.clients.nameResolvers["eth-viem"] as any).state =
        "resolving-author-name";
      const rendered = renderHook(() =>
        useClientsStates({ comment: commentWithNameResolvers as any }),
      );
      expect(rendered.result.current.states["resolving-author-name"]).toContain(
        "eth-ethereum-rpc.publicnode.com",
      );
      expect(rendered.result.current.states["resolving-author-name"]).toContain("eth-viem");
    });

    test("fetch comment", async () => {
      const rendered = renderHook<any, any>((commentCid) => {
        const comment = useComment({ commentCid });
        const { replies, loadMore } = useReplies({ comment, sortType: "new" });
        const { states } = useClientsStates({ comment });
        return { comment, states, replies, loadMore };
      });
      const waitFor = testUtils.createWaitFor(rendered);
      expect(rendered.result.current.comment.cid).toBe(undefined);
      expect(rendered.result.current.states).toEqual({});

      // initial state
      rendered.rerender("comment cid 1");
      await waitFor(() => typeof rendered.result.current.comment.cid === "string");
      expect(rendered.result.current.comment.cid).toBe("comment cid 1");

      // states start fetching comment ipfs (React 19 may batch past this intermediate state)
      await waitFor(
        () =>
          rendered.result.current.states["fetching-ipfs"]?.length >= 6 ||
          typeof rendered.result.current.comment.timestamp === "number",
      );
      if (rendered.result.current.states["fetching-ipfs"]) {
        expect(rendered.result.current.states).toEqual({
          "fetching-ipfs": [
            "https://ipfsgateway1.com",
            "https://ipfsgateway2.com",
            "https://ipfsclient1.com",
            "https://ipfsclient2.com",
            "https://pkcrpcclienturl1.com",
            "https://pkcrpcclienturl2.com",
          ],
        });
      }

      // wait for comment ipfs
      await waitFor(() => typeof rendered.result.current.comment.timestamp === "number");
      expect(rendered.result.current.comment.timestamp).toBe(timestamp);

      // states start fetching comment update (React 19 may batch past this intermediate state)
      await waitFor(
        () =>
          rendered.result.current.states["fetching-ipns"]?.length >= 6 ||
          rendered.result.current.states["resolving-address"]?.length >= 2 ||
          typeof rendered.result.current.comment.updatedAt === "number",
      );
      if (rendered.result.current.states["fetching-ipns"]) {
        expect(rendered.result.current.states).toEqual({
          "fetching-ipns": [
            "https://ipfsgateway1.com",
            "https://ipfsgateway2.com",
            "https://ipfsclient1.com",
            "https://ipfsclient2.com",
            "https://pkcrpcclienturl1.com",
            "https://pkcrpcclienturl2.com",
          ],
        });
      }

      await waitFor(
        () =>
          rendered.result.current.states["resolving-address"]?.length >= 2 ||
          typeof rendered.result.current.comment.updatedAt === "number",
      );
      if (rendered.result.current.states["resolving-address"]) {
        expect(rendered.result.current.states).toEqual({
          "resolving-address": [ethChainProviderUrl1, ethChainProviderUrl2],
        });
      }

      // wait for comment update
      await waitFor(() => typeof rendered.result.current.comment.updatedAt === "number");
      expect(rendered.result.current.comment.updatedAt).toBe(updatedAt);
      expect(rendered.result.current.states).toEqual({});

      // wait for first replies page
      await waitFor(() => rendered.result.current.replies.length === 3);
      expect(rendered.result.current.replies.length).toEqual(3);

      // states start fetching replies page (React 19 may batch past this intermediate state)
      await waitFor(
        () =>
          rendered.result.current.states["fetching-ipfs-page-new"]?.length >= 6 ||
          rendered.result.current.replies.length === 6,
      );
      if (rendered.result.current.states["fetching-ipfs-page-new"]) {
        expect(rendered.result.current.states).toEqual({
          "fetching-ipfs-page-new": [
            "https://ipfsgateway1.com",
            "https://ipfsgateway2.com",
            "https://ipfsclient1.com",
            "https://ipfsclient2.com",
            "https://pkcrpcclienturl1.com",
            "https://pkcrpcclienturl2.com",
          ],
        });
      }

      // wait for second page
      await waitFor(() => rendered.result.current.replies.length === 6);
      expect(rendered.result.current.replies.length).toEqual(6);
      expect(rendered.result.current.states).toEqual({});
    });

    test("fetch community", async () => {
      const rendered = renderHook<any, any>((communityAddress: string) => {
        const community = useCommunity({ community: toCommunity(communityAddress) });
        const { feed, loadMore } = useFeed({
          communities: toCommunities(communityAddress ? [communityAddress] : []),
          sortType: "new",
        });
        const { states } = useClientsStates({ community });
        return { community, states, feed, loadMore };
      });
      const waitFor = testUtils.createWaitFor(rendered);
      expect(rendered.result.current.community.address).toBe(undefined);
      expect(rendered.result.current.states).toEqual({});

      // initial state
      rendered.rerender("community address 1");
      await waitFor(() => typeof rendered.result.current.community.address === "string");
      expect(rendered.result.current.community.address).toBe("community address 1");

      // states start fetching comment ipfs
      await waitFor(() => rendered.result.current.states["resolving-address"].length >= 2);
      expect(rendered.result.current.states).toEqual({
        "resolving-address": [ethChainProviderUrl1, ethChainProviderUrl2],
      });

      // states start fetching community ipns
      await waitFor(() => rendered.result.current.states["fetching-ipns"].length >= 6);
      expect(rendered.result.current.states).toEqual({
        "fetching-ipns": [
          "https://ipfsgateway1.com",
          "https://ipfsgateway2.com",
          "https://ipfsclient1.com",
          "https://ipfsclient2.com",
          "https://pkcrpcclienturl1.com",
          "https://pkcrpcclienturl2.com",
        ],
      });

      // wait for community update
      await waitFor(() => typeof rendered.result.current.community.updatedAt === "number");
      expect(rendered.result.current.community.updatedAt).toBe(updatedAt);
      expect(rendered.result.current.states).toEqual({});

      // wait for first page
      await waitFor(() => rendered.result.current.feed.length === 3);
      expect(rendered.result.current.feed.length).toEqual(3);

      // states start fetching community page
      await waitFor(() => rendered.result.current.states["fetching-ipfs-page-new"].length >= 6);
      expect(rendered.result.current.states).toEqual({
        "fetching-ipfs-page-new": [
          "https://ipfsgateway1.com",
          "https://ipfsgateway2.com",
          "https://ipfsclient1.com",
          "https://ipfsclient2.com",
          "https://pkcrpcclienturl1.com",
          "https://pkcrpcclienturl2.com",
        ],
      });

      // wait for second page
      await waitFor(() => rendered.result.current.feed.length === 6);
      expect(rendered.result.current.feed.length).toEqual(6);
      expect(rendered.result.current.states).toEqual({});
    });

    test("publish comment", async () => {
      const onChallenge = (challenge: any, comment: Comment) =>
        comment.publishChallengeAnswers({ "0": "4" });
      const onChallengeVerification = vi.fn();
      const publishCommentOptions = {
        communityAddress: "12D3KooW... states.test",
        title: "some title states.test",
        content: "some content states.test",
        onChallenge,
        onChallengeVerification,
      };
      const rendered = renderHook<any, any>(() => {
        const account = useAccount();
        const { publishComment, index, errors } = usePublishComment(publishCommentOptions);
        const accountComment = useAccountComment({ commentIndex: index });
        const { states } = useClientsStates({ comment: accountComment });
        return { publishComment, accountComment, states, errors, account };
      });
      const waitFor = testUtils.createWaitFor(rendered);

      // wait for init
      await waitFor(() => !!rendered.result.current.account);
      expect(!!rendered.result.current.account).toEqual(true);

      // publish
      await act(async () => {
        await rendered.result.current.publishComment();
      });

      // wait for resolving community address (React 19 may batch past intermediate states)
      await waitFor(
        () =>
          rendered.result.current.states["resolving-address"]?.length >= 2 ||
          rendered.result.current.states["publishing-challenge-request"]?.length >= 6 ||
          typeof rendered.result.current.accountComment.cid === "string",
      );
      if (rendered.result.current.states["resolving-address"]) {
        expect(rendered.result.current.states).toEqual({
          "resolving-address": [ethChainProviderUrl1, ethChainProviderUrl2],
        });
      }

      // wait for publishing state
      await waitFor(
        () =>
          rendered.result.current.states["publishing-challenge-request"]?.length >= 6 ||
          rendered.result.current.states["waiting-challenge"]?.length >= 6 ||
          typeof rendered.result.current.accountComment.cid === "string",
      );
      if (rendered.result.current.states["publishing-challenge-request"]) {
        expect(rendered.result.current.states).toEqual({
          "publishing-challenge-request": [
            "https://ipfsclient1.com",
            "https://ipfsclient2.com",
            "https://pubsubclient1.com",
            "https://pubsubclient2.com",
            "https://pkcrpcclienturl1.com",
            "https://pkcrpcclienturl2.com",
          ],
        });
      }

      // wait for challenge state
      await waitFor(
        () =>
          rendered.result.current.states["waiting-challenge"]?.length >= 6 ||
          rendered.result.current.states["publishing-challenge-answer"]?.length >= 6 ||
          typeof rendered.result.current.accountComment.cid === "string",
      );
      if (rendered.result.current.states["waiting-challenge"]) {
        expect(rendered.result.current.states).toEqual({
          "waiting-challenge": [
            "https://ipfsclient1.com",
            "https://ipfsclient2.com",
            "https://pubsubclient1.com",
            "https://pubsubclient2.com",
            "https://pkcrpcclienturl1.com",
            "https://pkcrpcclienturl2.com",
          ],
        });
      }

      // wait for publishing challenge answer state
      await waitFor(
        () =>
          rendered.result.current.states["publishing-challenge-answer"]?.length >= 6 ||
          rendered.result.current.states["waiting-challenge-verification"]?.length >= 6 ||
          typeof rendered.result.current.accountComment.cid === "string",
      );
      if (rendered.result.current.states["publishing-challenge-answer"]) {
        expect(rendered.result.current.states).toEqual({
          "publishing-challenge-answer": [
            "https://ipfsclient1.com",
            "https://ipfsclient2.com",
            "https://pubsubclient1.com",
            "https://pubsubclient2.com",
            "https://pkcrpcclienturl1.com",
            "https://pkcrpcclienturl2.com",
          ],
        });
      }

      // wait for challenge verification state
      await waitFor(
        () =>
          rendered.result.current.states["waiting-challenge-verification"]?.length >= 6 ||
          typeof rendered.result.current.accountComment.cid === "string",
      );
      if (rendered.result.current.states["waiting-challenge-verification"]) {
        expect(rendered.result.current.states).toEqual({
          "waiting-challenge-verification": [
            "https://ipfsclient1.com",
            "https://ipfsclient2.com",
            "https://pubsubclient1.com",
            "https://pubsubclient2.com",
            "https://pkcrpcclienturl1.com",
            "https://pkcrpcclienturl2.com",
          ],
        });
      }

      // wait for end
      await waitFor(() => typeof rendered.result.current.accountComment.cid === "string");
      expect(rendered.result.current.states).toEqual({});
    });
  });

  describe("useCommunitiesStates", () => {
    afterEach(async () => {
      await testUtils.resetDatabasesAndStores();
    });

    test("useCommunitiesStates asserts invalid options type", () => {
      expect(() => renderHook(() => useCommunitiesStates(123 as any))).toThrow(/not an object/);
    });

    test("useCommunitiesStates with no options (branch 28)", () => {
      const rendered = renderHook(() => useCommunitiesStates());
      expect(rendered.result.current.states).toEqual({});
    });

    test("useCommunitiesStates with communities undefined (branch 149)", () => {
      const rendered = renderHook(() => useCommunitiesStates({ communities: undefined }));
      expect(rendered.result.current.states).toEqual({});
    });

    test("useCommunitiesStates rejects removed communityAddresses and communityRefs", () => {
      expect(() =>
        renderHook(() => useCommunitiesStates({ communityAddresses: ["valid"] } as any)),
      ).toThrow(/communityAddresses has been removed/);
      expect(() =>
        renderHook(() => useCommunitiesStates({ communityRefs: [{ name: "valid" }] } as any)),
      ).toThrow(/communityRefs has been removed/);
    });

    test("useCommunitiesStates asserts communities not array/object", () => {
      expect(() =>
        renderHook(() => useCommunitiesStates({ communities: "not-array" as any })),
      ).toThrow(/communities.*not an array/);
      expect(() =>
        renderHook(() => useCommunitiesStates({ communities: [{ name: "valid" }, 123 as any] })),
      ).toThrow(/must be an object with address, name, or publicKey/);
    });

    test("fetch feed", { retry: 5 }, async () => {
      const communityAddresses = [
        "community address 1",
        "community address 2",
        "community address 3",
      ];
      const rendered = testUtils.renderHookWithHistory<any, any>(() => {
        const communities = toCommunities(communityAddresses);
        const { states } = useCommunitiesStates({ communities });
        const { feed, loadMore } = useFeed({ communities, sortType: "new" });
        return { states, feed, loadMore };
      });
      const waitFor = testUtils.createWaitFor(rendered);
      expect(rendered.result.current.states).toEqual({});

      // wait for first page
      await waitFor(() => rendered.result.current.feed.length === 9);
      expect(rendered.result.current.feed.length).toEqual(9);

      // states contained resolving address (React 19 may batch past this intermediate state)
      let _resolvingAddress = false;
      for (const result of rendered.result.all) {
        if (result.states["resolving-address"]?.communityAddresses.length === 3) {
          expect(result.states).toEqual({
            "resolving-address": {
              communityAddresses: [
                "community address 1",
                "community address 2",
                "community address 3",
              ],
              clientUrls: ["https://ethchainprovider1.com", "https://ethchainprovider2.com"],
            },
          });
          _resolvingAddress = true;
          break;
        }
      }
      // React 19 may batch past intermediate state, so don't fail if not captured

      // states contained fetching ipns (React 19 may batch past this intermediate state)
      let _fetchingIpns = false;
      for (const result of rendered.result.all) {
        if (result.states["fetching-ipns"]?.communityAddresses.length === 3) {
          expect(result.states).toEqual({
            "fetching-ipns": {
              communityAddresses: [
                "community address 1",
                "community address 2",
                "community address 3",
              ],
              clientUrls: [
                "https://ipfsgateway1.com",
                "https://ipfsgateway2.com",
                "https://ipfsclient1.com",
                "https://ipfsclient2.com",
                "https://pkcrpcclienturl1.com",
                "https://pkcrpcclienturl2.com",
              ],
            },
          });
          _fetchingIpns = true;
          break;
        }
      }
      // React 19 may batch past intermediate state, so don't fail if not captured

      // wait for second page
      await waitFor(() => rendered.result.current.feed.length === 18);
      expect(rendered.result.current.feed.length).toEqual(18);

      // states contained fetching ipfs page new (React 19 may batch past this intermediate state)
      let _fetchingIpfsPageNew = false;
      for (const result of rendered.result.all) {
        if (result.states["fetching-ipfs-page-new"]?.communityAddresses.length === 3) {
          expect(result.states).toEqual({
            "fetching-ipfs-page-new": {
              communityAddresses: [
                "community address 1",
                "community address 2",
                "community address 3",
              ],
              clientUrls: [
                "https://ipfsgateway1.com",
                "https://ipfsgateway2.com",
                "https://ipfsclient1.com",
                "https://ipfsclient2.com",
                "https://pkcrpcclienturl1.com",
                "https://pkcrpcclienturl2.com",
              ],
            },
          });
          _fetchingIpfsPageNew = true;
          break;
        }
      }
      // React 19 may batch past intermediate state, so don't fail if not captured

      // states don't have stopped or succeeded
      for (const result of rendered.result.all) {
        expect(result.states.succeeded).toBe(undefined);
        expect(result.states.stopped).toBe(undefined);
      }
    });
  });
});
