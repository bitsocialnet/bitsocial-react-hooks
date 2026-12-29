import EventEmitter from "events";
import type { PkcResolveAuthorNameOptions, PkcResolveAuthorNameResult } from "../pkc-types";
import type { ChallengeAnswersByIndex } from "../../types";

const loadingTime = 10;
export const simulateLoadingTime = () => new Promise((r) => setTimeout(r, loadingTime));

// keep a list of created and edited owner communities
// to reinitialize them with pkc.createCommunity()
let createdOwnerCommunities: any = {};
let editedOwnerCommunities: any = {};

// reset the pkc-js global state in between tests
export const resetPkcJsMock = () => {
  createdOwnerCommunities = {};
  editedOwnerCommunities = {};
};
export const debugPkcJsMock = () => {
  console.log({ createdOwnerCommunities, editedOwnerCommunities });
};

class NameResolverClient extends EventEmitter {
  state = "stopped";
}

export class PKC extends EventEmitter {
  nameResolvers: any[];
  _clientsManager: {
    clients: {
      nameResolvers: { [resolverKey: string]: NameResolverClient };
    };
  };

  constructor(options: any = {}) {
    super();
    this.nameResolvers = options?.nameResolvers || [];
    this._clientsManager = {
      clients: {
        nameResolvers: this.nameResolvers.reduce(
          (resolverClients: { [resolverKey: string]: NameResolverClient }, resolver: any) => ({
            ...resolverClients,
            [resolver.key]: new NameResolverClient(),
          }),
          {},
        ),
      },
    };
  }

  async resolveAuthorAddress(options: { address: string }) {
    const resolver = this.nameResolvers.find((nameResolver) =>
      nameResolver?.canResolve?.({ name: options.address }),
    );
    const resolverClient = resolver && this._clientsManager.clients.nameResolvers[resolver.key];
    if (resolverClient) {
      resolverClient.state = "resolving-author-name";
      resolverClient.emit("statechange", resolverClient.state);
    }
    await simulateLoadingTime();
    if (resolverClient) {
      resolverClient.state = "stopped";
      resolverClient.emit("statechange", resolverClient.state);
    }
    return "resolved author address";
  }

  async resolveAuthorName(
    options: PkcResolveAuthorNameOptions,
  ): Promise<PkcResolveAuthorNameResult> {
    const resolvedAuthorName = await this.resolveAuthorAddress({ address: options.name });
    return { resolvedAuthorName };
  }

  async createSigner() {
    return {
      privateKey: "private key",
      address: "address",
    };
  }

  async createCommunity(createCommunityOptions: any) {
    if (!createCommunityOptions) {
      createCommunityOptions = {};
    }
    const communityIdentifier =
      createCommunityOptions.address ||
      createCommunityOptions.name ||
      createCommunityOptions.publicKey;

    // no address provided so probably a user creating an owner community
    if (!communityIdentifier) {
      createCommunityOptions = {
        ...createCommunityOptions,
        address: "created community address",
      };
      // createdCommunityAddresses.push('created community address')
      createdOwnerCommunities[createCommunityOptions.address] = { ...createCommunityOptions };
    }
    // only address provided, so could be a previously created owner community
    // add props from previously created sub
    else if (
      (createdOwnerCommunities[createCommunityOptions.address] &&
        JSON.stringify(Object.keys(createCommunityOptions)) === '["address"]') ||
      (createdOwnerCommunities[createCommunityOptions.name] &&
        JSON.stringify(Object.keys(createCommunityOptions)) === '["name"]')
    ) {
      const ownerCommunityAddress = createCommunityOptions.address || createCommunityOptions.name;
      for (const prop in createdOwnerCommunities[ownerCommunityAddress]) {
        if (createdOwnerCommunities[ownerCommunityAddress][prop]) {
          createCommunityOptions[prop] = createdOwnerCommunities[ownerCommunityAddress][prop];
        }
      }
    }

    // add edited props if owner community was edited in the past
    if (editedOwnerCommunities[createCommunityOptions.address]) {
      for (const prop in editedOwnerCommunities[createCommunityOptions.address]) {
        if (editedOwnerCommunities[createCommunityOptions.address][prop]) {
          createCommunityOptions[prop] =
            editedOwnerCommunities[createCommunityOptions.address][prop];
        }
      }
    }

    return new Community(createCommunityOptions);
  }

  async getCommunity(options: { address: string }) {
    const address = options?.address;
    await simulateLoadingTime();
    const createCommunityOptions = { address };
    const community: any = new Community(createCommunityOptions);
    community.title = community.address + " title";
    const hotPageCid = community.address + " page cid hot";
    community.posts.pages.hot = community.posts.pageToGet(hotPageCid);
    community.posts.pageCids = {
      hot: hotPageCid,
      topAll: community.address + " page cid topAll",
      new: community.address + " page cid new",
      active: community.address + " page cid active",
    };
    community.modQueue.pageCids = {
      pendingApproval: community.address + " page cid pendingApproval",
    };
    return community;
  }

  // TODO: implement event communitieschange
  get communities() {
    return [
      ...new Set([
        "list community address 1",
        "list community address 2",
        ...Object.keys(createdOwnerCommunities),
      ]),
    ].map((address) => ({ publicKey: address, address, started: false }));
  }

  async createComment(createCommentOptions: any) {
    return new Comment(createCommentOptions);
  }

  async getComment(options: { cid: string }) {
    const cid = options?.cid;
    await simulateLoadingTime();
    const createCommentOptions = {
      cid,
      // useComment() requires timestamp or will use account comment instead of comment from store
      timestamp: 1670000000,
      ...this.commentToGet(cid),
    };
    return new Comment(createCommentOptions);
  }

  // mock this method to get a comment with different content, timestamp, address, etc
  commentToGet(commentCid?: string) {
    return {
      // content: 'mock some content'
      // author: {address: 'mock some address'},
      // timestamp: 1234
    };
  }

  async createVote() {
    return new Vote();
  }

  async createCommentEdit(createCommentEditOptions: any) {
    return new CommentEdit(createCommentEditOptions);
  }

  async createCommentModeration(createCommentModerationOptions: any) {
    return new CommentModeration(createCommentModerationOptions);
  }

  async createCommunityEdit(createCommunityEditOptions: any) {
    return new CommunityEdit(createCommunityEditOptions);
  }

  async fetchCid(options: { cid: string }) {
    const cid = options?.cid;
    if (cid?.startsWith("statscid")) {
      return JSON.stringify({ hourActiveUserCount: 1 });
    }
    throw Error(`pkc.fetchCid not implemented in pkc-js mock for cid '${cid}'`);
  }

  async pubsubSubscribe(communityAddress: string) {}
  async pubsubUnsubscribe(communityAddress: string) {}

  clients = (() => {
    const pkcRpcClients = {
      "http://localhost:9138": new PkcRpcClient(),
    };
    return {
      pkcRpcClients,
    };
  })();

  async validateComment(comment: any, validateCommentOptions: any) {}
}

class PkcRpcClient extends EventEmitter {
  state = "connecting";
  settings: any = undefined;
  constructor() {
    super();
    // simulate connecting to the rpc
    setTimeout(() => {
      this.state = "connected";
      this.settings = { challenges: {} };
      this.emit("statechange", this.state);
      this.emit("settingschange", this.settings);
    }, 10);
  }

  async setSettings(settings: any) {
    this.settings = settings;
    this.emit("settingschange", this.settings);
  }
}

export class Pages {
  pageCids: any = {};
  pages: any = {};
  community: any;
  comment: any;

  constructor(pagesOptions?: any) {
    Object.defineProperty(this, "community", {
      value: pagesOptions?.community,
      enumerable: false,
    });
    Object.defineProperty(this, "comment", { value: pagesOptions?.comment, enumerable: false });
  }

  async getPage(options: { cid: string }) {
    const cid = options?.cid;
    // need to wait twice otherwise react renders too fast and fetches too many pages in advance
    await simulateLoadingTime();
    return this.pageToGet(cid);
  }

  async validatePage(page: any) {}

  // mock this method to get pages with different content, or use to getPage without simulated loading time
  pageToGet(pageCid: string) {
    const communityAddress = this.community?.address || this.comment?.communityAddress;
    const isPendingApprovalPage = pageCid.includes("pendingApproval");
    const page: any = {
      nextCid: communityAddress + " " + pageCid + " - next page cid",
      comments: [],
    };
    const postCount = 100;
    let index = 0;
    while (index++ < postCount) {
      const comment: any = {
        timestamp: index,
        cid: pageCid + " comment cid " + index,
        communityAddress,
        upvoteCount: index,
        downvoteCount: 10,
        author: {
          address: pageCid + " author address " + index,
        },
        updatedAt: index,
      };
      if (isPendingApprovalPage) {
        comment.pendingApproval = true;
      }
      page.comments.push(comment);
    }
    return page;
  }
}

export class Community extends EventEmitter {
  updateCalledTimes = 0;
  stopCalledTimes = 0;
  updating = false;
  firstUpdate = true;
  address: string | undefined;
  publicKey: string | undefined;
  title: string | undefined;
  description: string | undefined;
  posts: Pages;
  modQueue: Pages;
  exportRecords: any[];
  updatedAt: number | undefined;
  statsCid: string | undefined;
  state: string;
  updatingState: string;

  constructor(createCommunityOptions?: any) {
    super();
    this.address =
      createCommunityOptions?.address ||
      createCommunityOptions?.name ||
      createCommunityOptions?.publicKey;
    this.publicKey = createCommunityOptions?.publicKey || this.address;
    this.title = createCommunityOptions?.title;
    this.description = createCommunityOptions?.description;
    this.statsCid = "statscid";
    this.state = "stopped";
    this.updatingState = "stopped";
    this.updatedAt = createCommunityOptions?.updatedAt;
    this.exportRecords = [];

    this.posts = new Pages({ community: this });
    // add community.posts from createCommunityOptions
    if (createCommunityOptions?.posts?.pages) {
      this.posts.pages = createCommunityOptions?.posts?.pages;
    }
    if (createCommunityOptions?.posts?.pageCids) {
      this.posts.pageCids = createCommunityOptions?.posts?.pageCids;
    }

    this.modQueue = new Pages({ community: this });
    // add community.modQueue from createCommunityOptions
    if (createCommunityOptions?.modQueue?.pageCids) {
      this.modQueue.pageCids = createCommunityOptions?.modQueue?.pageCids;
    }

    if (createCommunityOptions) {
      for (const prop in createCommunityOptions) {
        if (createCommunityOptions[prop] !== undefined) {
          const descriptor =
            Object.getOwnPropertyDescriptor(this, prop) ||
            Object.getOwnPropertyDescriptor(Object.getPrototypeOf(this), prop);
          if (descriptor && !descriptor.writable && !descriptor.set) {
            continue;
          }
          // @ts-ignore
          this[prop] = createCommunityOptions[prop];
        }
      }
    }

    const lookupKeys = ["address", "name", "publicKey"];
    const createCommunityOptionKeys = Object.keys(createCommunityOptions || {});
    const hasLookupIdentifier = Boolean(
      createCommunityOptions?.address ||
      createCommunityOptions?.name ||
      createCommunityOptions?.publicKey,
    );
    const lookupOnly =
      hasLookupIdentifier &&
      createCommunityOptionKeys.length > 0 &&
      createCommunityOptionKeys.every((key) => lookupKeys.includes(key));

    // only trigger a first update for lookup-only remote community instances
    if (!lookupOnly) {
      this.firstUpdate = false;
    }
  }

  async update() {
    this.updateCalledTimes++;
    if (!this.address) {
      throw Error(`can't update without community.address`);
    }
    // don't update twice
    if (this.updating) {
      return;
    }
    this.updating = true;

    this.state = "updating";
    this.updatingState = "fetching-ipns";
    this.emit("statechange", "updating");
    this.emit("updatingstatechange", "fetching-ipns");

    simulateLoadingTime().then(() => {
      this.simulateUpdateEvent();
    });
  }

  async stop() {
    this.stopCalledTimes++;
    if (this.state !== "updating") {
      return;
    }
    this.updating = false;
    this.state = "stopped";
    this.updatingState = "stopped";
    this.emit("statechange", "stopped");
    this.emit("updatingstatechange", "stopped");
  }

  async delete() {
    if (this.address) {
      delete createdOwnerCommunities[this.address];
      delete editedOwnerCommunities[this.address];
    }
  }

  get exports() {
    return this.exportRecords.map((record) => ({ ...record }));
  }

  async export(exportCommunityOptions: any = {}) {
    if (!this.address) {
      throw Error(`can't community.export with no community.address`);
    }
    const exportRecord = {
      exportId: `${this.address} export ${this.exportRecords.length + 1}`,
      name: this.address,
      publicKey: this.publicKey || this.address,
      includePrivateKey: exportCommunityOptions.includePrivateKey === true,
      progress: 0,
    };
    this.exportRecords.push(exportRecord);
    this.emit("exportschange", this.exports);
    simulateLoadingTime().then(() => {
      Object.assign(exportRecord, { progress: 1, url: `file://${this.address}.zip` });
      this.emit("exportschange", this.exports);
    });
    return { exportId: exportRecord.exportId };
  }

  simulateUpdateEvent() {
    if (this.state === "stopped" && this.stopCalledTimes > 0) {
      return;
    }
    if (this.firstUpdate) {
      this.simulateFirstUpdateEvent();
      return;
    }

    this.description = this.address + " description updated";
    // @ts-ignore
    this.updatedAt = this.updatedAt + 1;

    this.updating = false;
    this.updatingState = "succeeded";
    this.emit("update", this);
    this.emit("updatingstatechange", "succeeded");
  }

  // the first update event adds all the field from getCommunity
  async simulateFirstUpdateEvent() {
    this.firstUpdate = false;
    this.updatedAt = Math.floor(Date.now() / 1000);

    this.title = this.address + " title";
    const hotPageCid = this.address + " page cid hot";
    this.posts.pages.hot = this.posts.pageToGet(hotPageCid);
    this.posts.pageCids = {
      hot: hotPageCid,
      topAll: this.address + " page cid topAll",
      new: this.address + " page cid new",
      active: this.address + " page cid active",
    };
    this.modQueue.pageCids = {
      pendingApproval: this.address + " page cid pendingApproval",
    };

    // simulate the ipns update
    this.updatingState = "succeeded";
    this.emit("update", this);
    this.emit("updatingstatechange", "succeeded");

    // simulate the next update
    this.updatingState = "fetching-ipns";
    this.emit("updatingstatechange", "fetching-ipns");
    simulateLoadingTime().then(() => {
      this.simulateUpdateEvent();
    });
  }

  // use getting to easily mock it
  get roles() {
    return this.rolesToGet();
  }

  // mock this method to get different roles
  rolesToGet() {
    return {};
  }

  async edit(editCommunityOptions: any) {
    if (!this.address || typeof this.address !== "string") {
      throw Error(`can't community.edit with no community.address`);
    }
    const previousAddress = this.address;

    // do community.edit
    for (const prop in editCommunityOptions) {
      if (editCommunityOptions[prop] !== undefined) {
        const descriptor =
          Object.getOwnPropertyDescriptor(this, prop) ||
          Object.getOwnPropertyDescriptor(Object.getPrototypeOf(this), prop);
        if (descriptor && !descriptor.writable && !descriptor.set) {
          continue;
        }
        // @ts-ignore
        this[prop] = editCommunityOptions[prop];
      }
    }

    // keep a list of edited communities to reinitialize
    // them with pkc.createCommunity()
    editedOwnerCommunities[this.address] = {
      address: this.address,
      title: this.title,
      description: this.description,
    };

    // handle change of community.address
    if (editCommunityOptions.address) {
      // apply address change to editedOwnerCommunities
      editedOwnerCommunities[previousAddress] = {
        address: this.address,
        title: this.title,
        description: this.description,
      };
      delete editedOwnerCommunities[previousAddress];

      // apply address change to createdOwnerCommunities
      createdOwnerCommunities[this.address] = {
        ...createdOwnerCommunities[previousAddress],
        address: this.address,
      };
      delete createdOwnerCommunities[previousAddress];
    }
  }
}
// make roles enumarable so it acts like a regular prop
Object.defineProperty(Community.prototype, "roles", { enumerable: true });

let challengeRequestCount = 0;
let challengeAnswerCount = 0;
// kept outside the instances so the hooks never copy it into stored or cloned publications
const publishCalledPublications = new WeakSet<object>();

class Publication extends EventEmitter {
  timestamp: number | undefined;
  content: string | undefined;
  cid: string | undefined;
  challengeRequestId = `r${++challengeRequestCount}`;
  challengeAnswerId = `a${++challengeAnswerCount}`;
  state: string | undefined;
  publishingState: string | undefined;

  async publish() {
    // like pkc-js 0.0.154, an instance runs one challenge exchange: publishing again needs a new
    // instance (the mock has no pre-flight that could reject before anything is sent)
    if (publishCalledPublications.has(this)) {
      throw Object.assign(
        Error(
          "pkc-js-mock publish() was already called on this publication instance, create a new instance to publish again",
        ),
        {
          code: "ERR_PUBLICATION_PUBLISH_ALREADY_CALLED",
          details: { state: this.state, publishingState: this.publishingState },
        },
      );
    }
    publishCalledPublications.add(this);
    this.state = "publishing";
    this.publishingState = "publishing-challenge-request";
    this.emit("statechange", "publishing");
    this.emit("publishingstatechange", "publishing-challenge-request");

    await simulateLoadingTime();
    this.simulateChallengeEvent();
  }

  simulateChallengeEvent() {
    this.publishingState = "waiting-challenge-answers";
    this.emit("publishingstatechange", "waiting-challenge-answers");

    const challenge = { type: "text", challenge: "2+2=?" };
    const challengeMessage = {
      type: "CHALLENGE",
      challengeRequestId: this.challengeRequestId,
      // keyed by challenge index, like pkc-js
      challenges: { "0": challenge },
    };
    this.emit("challenge", challengeMessage, this);
  }

  async publishChallengeAnswers(options: { challengeAnswers: ChallengeAnswersByIndex }) {
    const challengeAnswers = options?.challengeAnswers;
    // pkc-js rejects an array or an empty record
    if (
      !challengeAnswers ||
      typeof challengeAnswers !== "object" ||
      Array.isArray(challengeAnswers) ||
      Object.keys(challengeAnswers).length === 0
    ) {
      throw Error(
        `pkc-js-mock publishChallengeAnswers: challengeAnswers must be a non-empty record keyed by challenge index, got '${JSON.stringify(challengeAnswers)}'`,
      );
    }
    this.publishingState = "publishing-challenge-answer";
    this.emit("publishingstatechange", "publishing-challenge-answer");

    await simulateLoadingTime();
    this.publishingState = "waiting-challenge-verification";
    this.emit("publishingstatechange", "waiting-challenge-verification");

    await simulateLoadingTime();
    this.simulateChallengeVerificationEvent();
  }

  simulateChallengeVerificationEvent() {
    // if publication has content, create cid for this content and add it to comment and challengeVerificationMessage
    this.cid = this.content && `${this.content} cid`;
    const commentUpdate = this.cid && { cid: this.cid };

    const challengeVerificationMessage = {
      type: "CHALLENGEVERIFICATION",
      challengeRequestId: this.challengeRequestId,
      challengeAnswerId: this.challengeAnswerId,
      challengeSuccess: true,
      commentUpdate,
    };
    this.emit("challengeverification", challengeVerificationMessage, this);

    this.publishingState = "succeeded";
    this.emit("publishingstatechange", "succeeded");
  }

  // like pkc-js 0.0.154 for an error it recovers from, e.g. a challenge it cannot decrypt:
  // publishingState becomes "failed" but state stays "publishing" and the exchange goes on
  simulateRecoverableErrorEvent(error: Error) {
    this.publishingState = "failed";
    this.emit("error", error);
    this.emit("publishingstatechange", "failed");
  }

  // like a pkc-js publish() that rejects before a challenge exchange exists (signing, the signature
  // hook, the RPC publish call, no pubsub provider): state stays "publishing", no error event is
  // emitted and nothing is published. Call it in place of publish()
  async simulatePreflightPublishError(error: Error) {
    this.state = "publishing";
    this.emit("statechange", "publishing");
    await simulateLoadingTime();
    throw error;
  }

  stop() {
    if (this.state === "publishing" || this.publishingState !== "stopped") {
      this.state = "stopped";
      this.publishingState = "stopped";
      this.emit("statechange", "stopped");
      this.emit("publishingstatechange", "stopped");
    }
    if ((this as any).updating || (this as any).updatingState !== "stopped") {
      (this as any).state = "stopped";
      (this as any).updating = false;
      (this as any).updatingState = "stopped";
      this.emit("statechange", "stopped");
      this.emit("updatingstatechange", "stopped");
    }
  }
}

export class Comment extends Publication {
  updateCalledTimes = 0;
  updating = false;
  author: any;
  upvoteCount: number | undefined;
  downvoteCount: number | undefined;
  content: string | undefined;
  parentCid: string | undefined;
  replies: any;
  updatedAt: number | undefined;
  communityAddress: string | undefined;
  state: string;
  updatingState: string;
  publishingState: string;

  constructor(createCommentOptions?: any) {
    super();
    const rawComment = createCommentOptions?.raw?.comment;
    this.cid = createCommentOptions?.cid;
    this.upvoteCount = createCommentOptions?.upvoteCount;
    this.downvoteCount = createCommentOptions?.downvoteCount;
    this.content = createCommentOptions?.content ?? rawComment?.content;
    const author = createCommentOptions?.author ?? rawComment?.author;
    this.author = author ? { ...author } : undefined;
    if (this.author && createCommentOptions?.signer) {
      this.author.publicKey = createCommentOptions.signer.address;
      this.author.address = this.author.name || this.author.publicKey;
    }
    this.timestamp = createCommentOptions?.timestamp ?? rawComment?.timestamp;
    this.parentCid = createCommentOptions?.parentCid ?? rawComment?.parentCid;
    this.communityAddress = createCommentOptions?.communityAddress ?? rawComment?.communityAddress;
    (this as any).crosspost = createCommentOptions?.crosspost ?? rawComment?.crosspost;
    (this as any).gallery = createCommentOptions?.gallery ?? rawComment?.gallery;
    (this as any).link = createCommentOptions?.link ?? rawComment?.link;
    (this as any).raw = createCommentOptions?.raw;
    (this as any).signature = createCommentOptions?.signature ?? rawComment?.signature;
    (this as any).title = createCommentOptions?.title ?? rawComment?.title;
    this.state = "stopped";
    this.updatingState = "stopped";
    this.publishingState = "stopped";

    if (this.author?.address) {
      this.author.shortAddress = `short ${this.author.address}`;
    }

    this.replies = new Pages({ comment: this });

    // add comment.replies from createCommentOptions
    if (createCommentOptions?.replies?.pages) {
      this.replies.pages = createCommentOptions?.replies?.pages;
    }
    if (createCommentOptions?.replies?.pageCids) {
      this.replies.pageCids = createCommentOptions?.replies?.pageCids;
    }
  }

  async update() {
    this.updateCalledTimes++;
    if (this.updateCalledTimes > 5) {
      throw Error(
        "with the current hooks, comment.update() should be called maximum 5 times, this number might change if the hooks change and is only there to catch bugs, the real comment.update() can be called infinite times",
      );
    }
    // don't update twice
    if (this.updating) {
      return;
    }
    this.updating = true;

    this.state = "updating";
    this.updatingState = "fetching-ipfs";
    this.emit("statechange", "updating");
    this.emit("updatingstatechange", "fetching-ipfs");

    simulateLoadingTime().then(() => {
      this.simulateUpdateEvent();
    });
  }

  simulateUpdateEvent() {
    if (!this.updating) {
      return;
    }
    // if timestamp isn't defined, simulate fetching the comment ipfs
    if (!this.timestamp) {
      this.simulateFetchCommentIpfsUpdateEvent();
      return;
    }

    // simulate finding vote counts on an IPNS record
    this.upvoteCount = typeof this.upvoteCount === "number" ? this.upvoteCount + 2 : 3;
    this.downvoteCount = typeof this.downvoteCount === "number" ? this.downvoteCount + 1 : 1;
    this.updatedAt = Math.floor(Date.now() / 1000);

    this.updatingState = "succeeded";
    this.emit("update", this);
    this.emit("updatingstatechange", "succeeded");
  }

  async simulateFetchCommentIpfsUpdateEvent() {
    if (!this.updating) {
      return;
    }
    // use pkc.getComment() so mocking PKC.prototype.getComment works
    const commentIpfs = await new PKC().getComment({ cid: this.cid || "" });
    if (!this.updating) {
      return;
    }
    this.content = commentIpfs.content;
    this.author = commentIpfs.author;
    this.timestamp = commentIpfs.timestamp;
    this.parentCid = commentIpfs.parentCid;
    this.communityAddress = commentIpfs.communityAddress;

    // simulate the ipns update
    this.updatingState = "fetching-update-ipns";
    this.emit("update", this);
    this.emit("updatingstatechange", "fetching-update-ipns");
    simulateLoadingTime().then(() => {
      this.simulateUpdateEvent();
    });
  }
}

export class Vote extends Publication {}

export class CommentEdit extends Publication {}

export class CommentModeration extends Publication {}

export class CommunityEdit extends Publication {}

const createPkc: any = async (...args: any) => {
  return new PKC(...args);
};

createPkc.getShortAddress = (options: { address: string }) => {
  const address = options?.address;
  if (address.includes(".")) {
    return address;
  }
  return address.substring(2, 14);
};

createPkc.getShortCid = (options: { cid: string }) => {
  const cid = options?.cid;
  return cid.substring(2, 14);
};

export default createPkc;
