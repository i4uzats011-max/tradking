import { MongoClient } from "mongodb";

const globalForMongo = globalThis;

let clientPromise = null;

export function getMongoClient() {
  const uri = process.env.MONGO_URI;
  if (!uri) {
    throw new Error("MONGO_URI environment variable is not configured.");
  }
  if (!globalForMongo._mongoClientPromise) {
    const client = new MongoClient(uri, {
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 10000,
    });
    globalForMongo._mongoClientPromise = client.connect();
  }
  clientPromise = globalForMongo._mongoClientPromise;
  return clientPromise;
}

export async function getDb() {
  const client = await getMongoClient();
  // Uses database name from MONGO_URI (cargo_tracker_v2) or defaults cleanly
  return client.db();
}

export async function getCollections() {
  const db = await getDb();
  return {
    shipments: db.collection("courier_shipments"),
    batches: db.collection("courier_upload_batches"),
    logs: db.collection("courier_agent_logs"),
  };
}
