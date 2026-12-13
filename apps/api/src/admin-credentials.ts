import {randomUUID} from "node:crypto";
import mongoose,{Schema} from "mongoose";
import {Router} from "express";
import {z} from "zod";
import {emailSchema} from "@dairysync/domain";
import {User,Session,PasswordReset,AdminEvent,check,password,verify,transaction} from "./db";
import {cookie} from "./auth";
import {limiter} from "./limits";
import {generateOTP,otpHash,VerificationTicket} from "./email-verification";
import {mailer} from "./email/service";
const Challenge=mongoose.model("AdminCredentialChallenge",new Schema({
 _id:String,user:String,email:String,version:Number,digest:String,
 expires:{type:Date,expires:0},attempts:{type:Number,default:0}
}).index({user:1}));
export const credentialRouter=Router();
credentialRouter.use(limiter("admin-credentials",5,3600000,true));
const secret=z.string().min(1).max(128);
credentialRouter.post("/email-challenge",async(req,res)=>{
 const input=z.object({currentPassword:secret,email:emailSchema}).strict().parse(req.body);
 const user=await User.findById(res.locals.context.user);
 check(user&&await verify(input.currentPassword,user.hash),"Current password is incorrect",403);
 check(input.email!==user.email,"Enter a different email");
 check(!await User.exists({email:input.email}),"Email is unavailable",409);
 const id=randomUUID(),code=generateOTP();
 await Challenge.create({_id:id,user:user.id,email:input.email,version:user.authVersion,
 digest:otpHash(user.id,input.email,id,code),expires:new Date(Date.now()+300000)});
 try{await mailer.sendVerificationOTP(input.email,code)}catch{
 await Challenge.deleteOne({_id:id});
 throw new Error("Verification email unavailable");
 }
 res.json({challenge:id});
});
credentialRouter.post("/update",async(req,res)=>{
 const input=z.object({currentPassword:secret,newPassword:z.string().min(16).max(128).optional(),
 challenge:z.uuid().optional(),code:z.string().regex(/^\d{6}$/).optional()}).strict().parse(req.body);
 check(input.newPassword||input.challenge,"Choose an email or password change");
 const user=await User.findById(res.locals.context.user);
 check(user&&await verify(input.currentPassword,user.hash),"Current password is incorrect",403);
 const nextHash=input.newPassword?await password(input.newPassword):undefined;
 const result=await transaction(async s=>{
 const current=await User.findOne({_id:user.id,platformRole:"super_admin",authVersion:user.authVersion}).session(s);
 check(current,"Credentials changed. Sign in again.",401);
 let email:string|undefined;
 if(input.challenge){
 const challenge=await Challenge.findOneAndUpdate({_id:input.challenge,user:user.id,version:user.authVersion,
 expires:{$gt:new Date()},attempts:{$lt:5}},{$inc:{attempts:1}},{session:s,returnDocument:"after"});
 if(!challenge)return {invalid:true};
 if(challenge.digest!==otpHash(user.id,challenge.email!,challenge.id,input.code??""))return {invalid:true};
 email=challenge.email!;
 }
 const oldEmail=current.email;
 if(email){current.email=email;current.emailVerifiedAt=new Date()}
 if(nextHash){current.hash=nextHash;current.passwordChangedAt=new Date()}
 current.authVersion=(current.authVersion??0)+1;
 await current.save({session:s});
 await Session.deleteMany({user:user.id},{session:s});
 await PasswordReset.deleteMany({_id:user.id},{session:s});
 await VerificationTicket.deleteMany({user:user.id},{session:s});
 await Challenge.deleteMany({user:user.id},{session:s});
 await AdminEvent.create([{action:"credentials_changed",admin:user.id}],{session:s});
 return {invalid:false,oldEmail};
 });
 check(!result.invalid,"Invalid or expired verification code",400);
 res.clearCookie(cookie,{path:"/"}).json({changed:true});
 if(result.oldEmail)void mailer.sendPasswordChangedEmail(result.oldEmail).catch(()=>console.warn("Credential notification delivery failed"));
});
