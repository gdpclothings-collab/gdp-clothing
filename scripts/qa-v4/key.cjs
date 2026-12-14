const encode = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const data =
  encode({ alg: "HS256", typ: "JWT" }) +
  "." +
  encode({ role: process.argv[2], exp: Math.floor(Date.now() / 1000) + 300 });
console.log(
  data +
    "." +
    require("crypto")
      .createHmac("sha256", process.env.PGRST_JWT_SECRET)
      .update(data)
      .digest("base64url"),
);
