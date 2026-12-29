var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
import EventEmitter from "events";
const loadingTime = 10;
export const simulateLoadingTime = () => new Promise((r) => setTimeout(r, loadingTime));
// keep a list of created and edited owner communities
// to reinitialize them with pkc.createCommunity()
let createdOwnerCommunities = {};
let editedOwnerCommunities = {};
// reset the pkc-js global state in between tests
export const resetPkcJsMock = () => {
    createdOwnerCommunities = {};
    editedOwnerCommunities = {};
};
export const debugPkcJsMock = () => {
    console.log({ createdOwnerCommunities, editedOwnerCommunities });
};
class NameResolverClient extends EventEmitter {
    constructor() {
        super(...arguments);
        this.state = "stopped";
    }
}
export class PKC extends EventEmitter {
    constructor(options = {}) {
        super();
        this.clients = (() => {
            const pkcRpcClients = {
                "http://localhost:9138": new PkcRpcClient(),
            };
            return {
                pkcRpcClients,
            };
        })();
        this.nameResolvers = (options === null || options === void 0 ? void 0 : options.nameResolvers) || [];
        this._clientsManager = {
            clients: {
                nameResolvers: this.nameResolvers.reduce((resolverClients, resolver) => (Object.assign(Object.assign({}, resolverClients), { [resolver.key]: new NameResolverClient() })), {}),
            },
        };
    }
    resolveAuthorAddress(options) {
        return __awaiter(this, void 0, void 0, function* () {
            const resolver = this.nameResolvers.find((nameResolver) => { var _a; return (_a = nameResolver === null || nameResolver === void 0 ? void 0 : nameResolver.canResolve) === null || _a === void 0 ? void 0 : _a.call(nameResolver, { name: options.address }); });
            const resolverClient = resolver && this._clientsManager.clients.nameResolvers[resolver.key];
            if (resolverClient) {
                resolverClient.state = "resolving-author-name";
                resolverClient.emit("statechange", resolverClient.state);
            }
            yield simulateLoadingTime();
            if (resolverClient) {
                resolverClient.state = "stopped";
                resolverClient.emit("statechange", resolverClient.state);
            }
            return "resolved author address";
        });
    }
    resolveAuthorName(options) {
        return __awaiter(this, void 0, void 0, function* () {
            const resolvedAuthorName = yield this.resolveAuthorAddress({ address: options.name });
            return { resolvedAuthorName };
        });
    }
    createSigner() {
        return __awaiter(this, void 0, void 0, function* () {
            return {
                privateKey: "private key",
                address: "address",
            };
        });
    }
    createCommunity(createCommunityOptions) {
        return __awaiter(this, void 0, void 0, function* () {
            if (!createCommunityOptions) {
                createCommunityOptions = {};
            }
            const communityIdentifier = createCommunityOptions.address ||
                createCommunityOptions.name ||
                createCommunityOptions.publicKey;
            // no address provided so probably a user creating an owner community
            if (!communityIdentifier) {
                createCommunityOptions = Object.assign(Object.assign({}, createCommunityOptions), { address: "created community address" });
                // createdCommunityAddresses.push('created community address')
                createdOwnerCommunities[createCommunityOptions.address] = Object.assign({}, createCommunityOptions);
            }
            // only address provided, so could be a previously created owner community
            // add props from previously created sub
            else if ((createdOwnerCommunities[createCommunityOptions.address] &&
                JSON.stringify(Object.keys(createCommunityOptions)) === '["address"]') ||
                (createdOwnerCommunities[createCommunityOptions.name] &&
                    JSON.stringify(Object.keys(createCommunityOptions)) === '["name"]')) {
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
        });
    }
    getCommunity(options) {
        return __awaiter(this, void 0, void 0, function* () {
            const address = options === null || options === void 0 ? void 0 : options.address;
            yield simulateLoadingTime();
            const createCommunityOptions = { address };
            const community = new Community(createCommunityOptions);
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
        });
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
    createComment(createCommentOptions) {
        return __awaiter(this, void 0, void 0, function* () {
            return new Comment(createCommentOptions);
        });
    }
    getComment(options) {
        return __awaiter(this, void 0, void 0, function* () {
            const cid = options === null || options === void 0 ? void 0 : options.cid;
            yield simulateLoadingTime();
            const createCommentOptions = Object.assign({ cid, 
                // useComment() requires timestamp or will use account comment instead of comment from store
                timestamp: 1670000000 }, this.commentToGet(cid));
            return new Comment(createCommentOptions);
        });
    }
    // mock this method to get a comment with different content, timestamp, address, etc
    commentToGet(commentCid) {
        return {
        // content: 'mock some content'
        // author: {address: 'mock some address'},
        // timestamp: 1234
        };
    }
    createVote() {
        return __awaiter(this, void 0, void 0, function* () {
            return new Vote();
        });
    }
    createCommentEdit(createCommentEditOptions) {
        return __awaiter(this, void 0, void 0, function* () {
            return new CommentEdit(createCommentEditOptions);
        });
    }
    createCommentModeration(createCommentModerationOptions) {
        return __awaiter(this, void 0, void 0, function* () {
            return new CommentModeration(createCommentModerationOptions);
        });
    }
    createCommunityEdit(createCommunityEditOptions) {
        return __awaiter(this, void 0, void 0, function* () {
            return new CommunityEdit(createCommunityEditOptions);
        });
    }
    fetchCid(options) {
        return __awaiter(this, void 0, void 0, function* () {
            const cid = options === null || options === void 0 ? void 0 : options.cid;
            if (cid === null || cid === void 0 ? void 0 : cid.startsWith("statscid")) {
                return JSON.stringify({ hourActiveUserCount: 1 });
            }
            throw Error(`pkc.fetchCid not implemented in pkc-js mock for cid '${cid}'`);
        });
    }
    pubsubSubscribe(communityAddress) {
        return __awaiter(this, void 0, void 0, function* () { });
    }
    pubsubUnsubscribe(communityAddress) {
        return __awaiter(this, void 0, void 0, function* () { });
    }
    validateComment(comment, validateCommentOptions) {
        return __awaiter(this, void 0, void 0, function* () { });
    }
}
class PkcRpcClient extends EventEmitter {
    constructor() {
        super();
        this.state = "connecting";
        this.settings = undefined;
        // simulate connecting to the rpc
        setTimeout(() => {
            this.state = "connected";
            this.settings = { challenges: {} };
            this.emit("statechange", this.state);
            this.emit("settingschange", this.settings);
        }, 10);
    }
    setSettings(settings) {
        return __awaiter(this, void 0, void 0, function* () {
            this.settings = settings;
            this.emit("settingschange", this.settings);
        });
    }
}
export class Pages {
    constructor(pagesOptions) {
        this.pageCids = {};
        this.pages = {};
        Object.defineProperty(this, "community", {
            value: pagesOptions === null || pagesOptions === void 0 ? void 0 : pagesOptions.community,
            enumerable: false,
        });
        Object.defineProperty(this, "comment", { value: pagesOptions === null || pagesOptions === void 0 ? void 0 : pagesOptions.comment, enumerable: false });
    }
    getPage(options) {
        return __awaiter(this, void 0, void 0, function* () {
            const cid = options === null || options === void 0 ? void 0 : options.cid;
            // need to wait twice otherwise react renders too fast and fetches too many pages in advance
            yield simulateLoadingTime();
            return this.pageToGet(cid);
        });
    }
    validatePage(page) {
        return __awaiter(this, void 0, void 0, function* () { });
    }
    // mock this method to get pages with different content, or use to getPage without simulated loading time
    pageToGet(pageCid) {
        var _a, _b;
        const communityAddress = ((_a = this.community) === null || _a === void 0 ? void 0 : _a.address) || ((_b = this.comment) === null || _b === void 0 ? void 0 : _b.communityAddress);
        const isPendingApprovalPage = pageCid.includes("pendingApproval");
        const page = {
            nextCid: communityAddress + " " + pageCid + " - next page cid",
            comments: [],
        };
        const postCount = 100;
        let index = 0;
        while (index++ < postCount) {
            const comment = {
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
    constructor(createCommunityOptions) {
        var _a, _b, _c, _d, _e, _f;
        super();
        this.updateCalledTimes = 0;
        this.stopCalledTimes = 0;
        this.updating = false;
        this.firstUpdate = true;
        this.address =
            (createCommunityOptions === null || createCommunityOptions === void 0 ? void 0 : createCommunityOptions.address) ||
                (createCommunityOptions === null || createCommunityOptions === void 0 ? void 0 : createCommunityOptions.name) ||
                (createCommunityOptions === null || createCommunityOptions === void 0 ? void 0 : createCommunityOptions.publicKey);
        this.publicKey = (createCommunityOptions === null || createCommunityOptions === void 0 ? void 0 : createCommunityOptions.publicKey) || this.address;
        this.title = createCommunityOptions === null || createCommunityOptions === void 0 ? void 0 : createCommunityOptions.title;
        this.description = createCommunityOptions === null || createCommunityOptions === void 0 ? void 0 : createCommunityOptions.description;
        this.statsCid = "statscid";
        this.state = "stopped";
        this.updatingState = "stopped";
        this.updatedAt = createCommunityOptions === null || createCommunityOptions === void 0 ? void 0 : createCommunityOptions.updatedAt;
        this.exportRecords = [];
        this.posts = new Pages({ community: this });
        // add community.posts from createCommunityOptions
        if ((_a = createCommunityOptions === null || createCommunityOptions === void 0 ? void 0 : createCommunityOptions.posts) === null || _a === void 0 ? void 0 : _a.pages) {
            this.posts.pages = (_b = createCommunityOptions === null || createCommunityOptions === void 0 ? void 0 : createCommunityOptions.posts) === null || _b === void 0 ? void 0 : _b.pages;
        }
        if ((_c = createCommunityOptions === null || createCommunityOptions === void 0 ? void 0 : createCommunityOptions.posts) === null || _c === void 0 ? void 0 : _c.pageCids) {
            this.posts.pageCids = (_d = createCommunityOptions === null || createCommunityOptions === void 0 ? void 0 : createCommunityOptions.posts) === null || _d === void 0 ? void 0 : _d.pageCids;
        }
        this.modQueue = new Pages({ community: this });
        // add community.modQueue from createCommunityOptions
        if ((_e = createCommunityOptions === null || createCommunityOptions === void 0 ? void 0 : createCommunityOptions.modQueue) === null || _e === void 0 ? void 0 : _e.pageCids) {
            this.modQueue.pageCids = (_f = createCommunityOptions === null || createCommunityOptions === void 0 ? void 0 : createCommunityOptions.modQueue) === null || _f === void 0 ? void 0 : _f.pageCids;
        }
        if (createCommunityOptions) {
            for (const prop in createCommunityOptions) {
                if (createCommunityOptions[prop] !== undefined) {
                    const descriptor = Object.getOwnPropertyDescriptor(this, prop) ||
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
        const hasLookupIdentifier = Boolean((createCommunityOptions === null || createCommunityOptions === void 0 ? void 0 : createCommunityOptions.address) ||
            (createCommunityOptions === null || createCommunityOptions === void 0 ? void 0 : createCommunityOptions.name) ||
            (createCommunityOptions === null || createCommunityOptions === void 0 ? void 0 : createCommunityOptions.publicKey));
        const lookupOnly = hasLookupIdentifier &&
            createCommunityOptionKeys.length > 0 &&
            createCommunityOptionKeys.every((key) => lookupKeys.includes(key));
        // only trigger a first update for lookup-only remote community instances
        if (!lookupOnly) {
            this.firstUpdate = false;
        }
    }
    update() {
        return __awaiter(this, void 0, void 0, function* () {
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
        });
    }
    stop() {
        return __awaiter(this, void 0, void 0, function* () {
            this.stopCalledTimes++;
            if (this.state !== "updating") {
                return;
            }
            this.updating = false;
            this.state = "stopped";
            this.updatingState = "stopped";
            this.emit("statechange", "stopped");
            this.emit("updatingstatechange", "stopped");
        });
    }
    delete() {
        return __awaiter(this, void 0, void 0, function* () {
            if (this.address) {
                delete createdOwnerCommunities[this.address];
                delete editedOwnerCommunities[this.address];
            }
        });
    }
    get exports() {
        return this.exportRecords.map((record) => (Object.assign({}, record)));
    }
    export() {
        return __awaiter(this, arguments, void 0, function* (exportCommunityOptions = {}) {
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
        });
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
    simulateFirstUpdateEvent() {
        return __awaiter(this, void 0, void 0, function* () {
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
    edit(editCommunityOptions) {
        return __awaiter(this, void 0, void 0, function* () {
            if (!this.address || typeof this.address !== "string") {
                throw Error(`can't community.edit with no community.address`);
            }
            const previousAddress = this.address;
            // do community.edit
            for (const prop in editCommunityOptions) {
                if (editCommunityOptions[prop] !== undefined) {
                    const descriptor = Object.getOwnPropertyDescriptor(this, prop) ||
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
                createdOwnerCommunities[this.address] = Object.assign(Object.assign({}, createdOwnerCommunities[previousAddress]), { address: this.address });
                delete createdOwnerCommunities[previousAddress];
            }
        });
    }
}
// make roles enumarable so it acts like a regular prop
Object.defineProperty(Community.prototype, "roles", { enumerable: true });
let challengeRequestCount = 0;
let challengeAnswerCount = 0;
// kept outside the instances so the hooks never copy it into stored or cloned publications
const publishCalledPublications = new WeakSet();
class Publication extends EventEmitter {
    constructor() {
        super(...arguments);
        this.challengeRequestId = `r${++challengeRequestCount}`;
        this.challengeAnswerId = `a${++challengeAnswerCount}`;
    }
    publish() {
        return __awaiter(this, void 0, void 0, function* () {
            // like pkc-js 0.0.154, an instance runs one challenge exchange: publishing again needs a new
            // instance (the mock has no pre-flight that could reject before anything is sent)
            if (publishCalledPublications.has(this)) {
                throw Object.assign(Error("pkc-js-mock publish() was already called on this publication instance, create a new instance to publish again"), {
                    code: "ERR_PUBLICATION_PUBLISH_ALREADY_CALLED",
                    details: { state: this.state, publishingState: this.publishingState },
                });
            }
            publishCalledPublications.add(this);
            this.state = "publishing";
            this.publishingState = "publishing-challenge-request";
            this.emit("statechange", "publishing");
            this.emit("publishingstatechange", "publishing-challenge-request");
            yield simulateLoadingTime();
            this.simulateChallengeEvent();
        });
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
    publishChallengeAnswers(options) {
        return __awaiter(this, void 0, void 0, function* () {
            const challengeAnswers = options === null || options === void 0 ? void 0 : options.challengeAnswers;
            // pkc-js rejects an array or an empty record
            if (!challengeAnswers ||
                typeof challengeAnswers !== "object" ||
                Array.isArray(challengeAnswers) ||
                Object.keys(challengeAnswers).length === 0) {
                throw Error(`pkc-js-mock publishChallengeAnswers: challengeAnswers must be a non-empty record keyed by challenge index, got '${JSON.stringify(challengeAnswers)}'`);
            }
            this.publishingState = "publishing-challenge-answer";
            this.emit("publishingstatechange", "publishing-challenge-answer");
            yield simulateLoadingTime();
            this.publishingState = "waiting-challenge-verification";
            this.emit("publishingstatechange", "waiting-challenge-verification");
            yield simulateLoadingTime();
            this.simulateChallengeVerificationEvent();
        });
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
    simulateRecoverableErrorEvent(error) {
        this.publishingState = "failed";
        this.emit("error", error);
        this.emit("publishingstatechange", "failed");
    }
    // like a pkc-js publish() that rejects before a challenge exchange exists (signing, the signature
    // hook, the RPC publish call, no pubsub provider): state stays "publishing", no error event is
    // emitted and nothing is published. Call it in place of publish()
    simulatePreflightPublishError(error) {
        return __awaiter(this, void 0, void 0, function* () {
            this.state = "publishing";
            this.emit("statechange", "publishing");
            yield simulateLoadingTime();
            throw error;
        });
    }
    stop() {
        if (this.state === "publishing" || this.publishingState !== "stopped") {
            this.state = "stopped";
            this.publishingState = "stopped";
            this.emit("statechange", "stopped");
            this.emit("publishingstatechange", "stopped");
        }
        if (this.updating || this.updatingState !== "stopped") {
            this.state = "stopped";
            this.updating = false;
            this.updatingState = "stopped";
            this.emit("statechange", "stopped");
            this.emit("updatingstatechange", "stopped");
        }
    }
}
export class Comment extends Publication {
    constructor(createCommentOptions) {
        var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o, _p, _q, _r;
        super();
        this.updateCalledTimes = 0;
        this.updating = false;
        const rawComment = (_a = createCommentOptions === null || createCommentOptions === void 0 ? void 0 : createCommentOptions.raw) === null || _a === void 0 ? void 0 : _a.comment;
        this.cid = createCommentOptions === null || createCommentOptions === void 0 ? void 0 : createCommentOptions.cid;
        this.upvoteCount = createCommentOptions === null || createCommentOptions === void 0 ? void 0 : createCommentOptions.upvoteCount;
        this.downvoteCount = createCommentOptions === null || createCommentOptions === void 0 ? void 0 : createCommentOptions.downvoteCount;
        this.content = (_b = createCommentOptions === null || createCommentOptions === void 0 ? void 0 : createCommentOptions.content) !== null && _b !== void 0 ? _b : rawComment === null || rawComment === void 0 ? void 0 : rawComment.content;
        const author = (_c = createCommentOptions === null || createCommentOptions === void 0 ? void 0 : createCommentOptions.author) !== null && _c !== void 0 ? _c : rawComment === null || rawComment === void 0 ? void 0 : rawComment.author;
        this.author = author ? Object.assign({}, author) : undefined;
        if (this.author && (createCommentOptions === null || createCommentOptions === void 0 ? void 0 : createCommentOptions.signer)) {
            this.author.publicKey = createCommentOptions.signer.address;
            this.author.address = this.author.name || this.author.publicKey;
        }
        this.timestamp = (_d = createCommentOptions === null || createCommentOptions === void 0 ? void 0 : createCommentOptions.timestamp) !== null && _d !== void 0 ? _d : rawComment === null || rawComment === void 0 ? void 0 : rawComment.timestamp;
        this.parentCid = (_e = createCommentOptions === null || createCommentOptions === void 0 ? void 0 : createCommentOptions.parentCid) !== null && _e !== void 0 ? _e : rawComment === null || rawComment === void 0 ? void 0 : rawComment.parentCid;
        this.communityAddress = (_f = createCommentOptions === null || createCommentOptions === void 0 ? void 0 : createCommentOptions.communityAddress) !== null && _f !== void 0 ? _f : rawComment === null || rawComment === void 0 ? void 0 : rawComment.communityAddress;
        this.crosspost = (_g = createCommentOptions === null || createCommentOptions === void 0 ? void 0 : createCommentOptions.crosspost) !== null && _g !== void 0 ? _g : rawComment === null || rawComment === void 0 ? void 0 : rawComment.crosspost;
        this.gallery = (_h = createCommentOptions === null || createCommentOptions === void 0 ? void 0 : createCommentOptions.gallery) !== null && _h !== void 0 ? _h : rawComment === null || rawComment === void 0 ? void 0 : rawComment.gallery;
        this.link = (_j = createCommentOptions === null || createCommentOptions === void 0 ? void 0 : createCommentOptions.link) !== null && _j !== void 0 ? _j : rawComment === null || rawComment === void 0 ? void 0 : rawComment.link;
        this.raw = createCommentOptions === null || createCommentOptions === void 0 ? void 0 : createCommentOptions.raw;
        this.signature = (_k = createCommentOptions === null || createCommentOptions === void 0 ? void 0 : createCommentOptions.signature) !== null && _k !== void 0 ? _k : rawComment === null || rawComment === void 0 ? void 0 : rawComment.signature;
        this.title = (_l = createCommentOptions === null || createCommentOptions === void 0 ? void 0 : createCommentOptions.title) !== null && _l !== void 0 ? _l : rawComment === null || rawComment === void 0 ? void 0 : rawComment.title;
        this.state = "stopped";
        this.updatingState = "stopped";
        this.publishingState = "stopped";
        if ((_m = this.author) === null || _m === void 0 ? void 0 : _m.address) {
            this.author.shortAddress = `short ${this.author.address}`;
        }
        this.replies = new Pages({ comment: this });
        // add comment.replies from createCommentOptions
        if ((_o = createCommentOptions === null || createCommentOptions === void 0 ? void 0 : createCommentOptions.replies) === null || _o === void 0 ? void 0 : _o.pages) {
            this.replies.pages = (_p = createCommentOptions === null || createCommentOptions === void 0 ? void 0 : createCommentOptions.replies) === null || _p === void 0 ? void 0 : _p.pages;
        }
        if ((_q = createCommentOptions === null || createCommentOptions === void 0 ? void 0 : createCommentOptions.replies) === null || _q === void 0 ? void 0 : _q.pageCids) {
            this.replies.pageCids = (_r = createCommentOptions === null || createCommentOptions === void 0 ? void 0 : createCommentOptions.replies) === null || _r === void 0 ? void 0 : _r.pageCids;
        }
    }
    update() {
        return __awaiter(this, void 0, void 0, function* () {
            this.updateCalledTimes++;
            if (this.updateCalledTimes > 5) {
                throw Error("with the current hooks, comment.update() should be called maximum 5 times, this number might change if the hooks change and is only there to catch bugs, the real comment.update() can be called infinite times");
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
    simulateFetchCommentIpfsUpdateEvent() {
        return __awaiter(this, void 0, void 0, function* () {
            if (!this.updating) {
                return;
            }
            // use pkc.getComment() so mocking PKC.prototype.getComment works
            const commentIpfs = yield new PKC().getComment({ cid: this.cid || "" });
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
        });
    }
}
export class Vote extends Publication {
}
export class CommentEdit extends Publication {
}
export class CommentModeration extends Publication {
}
export class CommunityEdit extends Publication {
}
const createPkc = (...args) => __awaiter(void 0, void 0, void 0, function* () {
    return new PKC(...args);
});
createPkc.getShortAddress = (options) => {
    const address = options === null || options === void 0 ? void 0 : options.address;
    if (address.includes(".")) {
        return address;
    }
    return address.substring(2, 14);
};
createPkc.getShortCid = (options) => {
    const cid = options === null || options === void 0 ? void 0 : options.cid;
    return cid.substring(2, 14);
};
export default createPkc;
//# sourceMappingURL=pkc-js-mock.js.map