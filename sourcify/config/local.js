const { RWStorageIdentifiers } = require("../server/services/storageServices/identifiers");

module.exports = {
  server: {
    port: 5555,
  },
  session: {
    // Required by Sourcify; safe to be static for a local lab.
    secret: process.env.SOURCIFY_SESSION_SECRET || "local-eth-lab-session-secret",
  },
  repositoryV1: {
    path: "/data/repositoryV1",
  },
  storage: {
    read: RWStorageIdentifiers.RepositoryV1,
    writeOrWarn: [],
    writeOrErr: [RWStorageIdentifiers.RepositoryV1],
  },
  corsAllowedOrigins: ["*"],
};
