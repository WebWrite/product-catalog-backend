import "dotenv/config"

const config = {
  mongodb: {
    url: process.env.DATABASE_URL,
    databaseName: process.env.MONGO_DB_NAME
  },

  migrationsDir: "migrations",
  changelogCollectionName: "changelog",
  lockCollectionName: "changelog_lock",
  lockTtl: 0,
  migrationFileExtension: ".js",
  useFileHash: false,
  moduleSystem: "esm"
}

export default config
