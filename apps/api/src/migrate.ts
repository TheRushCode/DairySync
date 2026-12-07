import mongoose from "mongoose";
import { connect } from "./db";
await connect();
console.log("Replica set verified and indexes created");
await mongoose.disconnect();
