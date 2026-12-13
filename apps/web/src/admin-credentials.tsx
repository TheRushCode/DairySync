import {useState} from "react";
import {api} from "./store";
import {Field,SubmitForm,val} from "./ui";
export function AdminCredentials(){
 const [challenge,setChallenge]=useState("");
 const [email,setEmail]=useState("");
 return <section className="card"><h2>Change administrator credentials</h2>
 <p>Confirm your current password. Email changes require a verification code sent to the new address. Saving signs out every administrator session for this account.</p>
 <SubmitForm onSubmit={async f=>{
 const address=val(f,"email").trim();
 const currentPassword=val(f,"currentPassword");
 if(address&&(!challenge||address!==email)){
 const result=await api("/admin/credentials/email-challenge",null,{email:address,currentPassword});
 setEmail(address);setChallenge(result.challenge);return;
 }
 const newPassword=val(f,"newPassword");
 if(newPassword!==val(f,"confirmPassword"))throw new Error("New passwords do not match");
 await api("/admin/credentials/update",null,{currentPassword,...(newPassword?{newPassword}:{}),
 ...(challenge&&address?{challenge,code:val(f,"code")}: {})});
 sessionStorage.removeItem("identity");location.replace("/admin/login");
 }}>
 <Field label="Current password"><input type="password" name="currentPassword" autoComplete="current-password" required maxLength={128}/></Field>
 <Field label="New administrator email (optional)"><input name="email" type="email" autoComplete="email"/></Field>
 <Field label="New password (optional, at least 16 characters)"><input name="newPassword" type="password" autoComplete="new-password" minLength={16} maxLength={128}/></Field>
 <Field label="Confirm new password"><input name="confirmPassword" type="password" autoComplete="new-password" maxLength={128}/></Field>
 {challenge&&<><p role="status">Verification code sent to {email}. It expires in five minutes.</p><Field label="Email verification code"><input name="code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6}/></Field></>}
 <button className="save">{challenge?"Save credentials":"Continue"}</button>
 </SubmitForm></section>;
}
