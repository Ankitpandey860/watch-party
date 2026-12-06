// A fake media server (SFU) for tests: records every call and can be told to fail. No network.
export class FakeSfu {
  constructor() {
    this.url = "wss://sfu.example.test";
    this.tokens = [];      // every token request
    this.micPolicy = [];   // { roomName, identity, allowed } in order
    this.removed = [];     // { roomName, identity }
    this.deletedRooms = [];
    this.failing = false;  // make server-side calls reject
    this.failTokens = false;
  }
  async createToken(args) {
    if (this.failTokens) throw Object.assign(new Error("sfu down"), { code: "SFU_DOWN" });
    this.tokens.push(args);
    return `fake-token-${this.tokens.length}`;
  }
  async setMicAllowed(roomName, identity, allowed) {
    if (this.failing) throw Object.assign(new Error("sfu down"), { code: "SFU_DOWN" });
    this.micPolicy.push({ roomName, identity, allowed });
  }
  async removeParticipant(roomName, identity) {
    if (this.failing) throw Object.assign(new Error("sfu down"), { code: "SFU_DOWN" });
    this.removed.push({ roomName, identity });
  }
  async deleteRoom(roomName) {
    if (this.failing) throw Object.assign(new Error("sfu down"), { code: "SFU_DOWN" });
    this.deletedRooms.push(roomName);
  }
  lastMicPolicy(identity) { return this.micPolicy.filter((m) => m.identity === identity).at(-1); }
}
