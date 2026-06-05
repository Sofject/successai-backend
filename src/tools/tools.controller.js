import * as toolsService from "./tools.service.js";
import * as openaiService from "./openai.service.js";

export async function checkHealth(req, res) {
  res.send({ message: "Health Checked."});
}

export async function cnameLookUP(req, res) {
  try {
    const { cnameRecords } = await toolsService.cnameLookUP(req.body.domain);
    res.send({ message: "Successfully Fetched", cnameRecords });
  } catch (error) {
      console.log("eror => ",error);
      res.send({ message: "Fetched Error", cnameRecords:"No Cname Record Found" });
  }
}

export async function spfChecker(req, res) {
  try {
    const { spfRecord } = await toolsService.spfChecker(req.body.domain, req.body.ip);
    res.send({ message: "Successfully Checked", spfRecord });
  } catch (error) {
      console.log("eror => ",error);
      res.send({ message: "Fetched Error", cnameRecords:"No Cname Record Found" });
  }
}

export async function dmarcChecker(req, res) {
  try {
    const { dmarcRecord } = await toolsService.dmarcChecker(req.body.domain);
    res.send({ message: "Successfully Checked", dmarcRecord });
  } catch (error) {
      console.log("eror => ",error);
      res.send({ message: "Fetched Error", dmarcRecord:"No Dmarc Record Found" });
  }
}

export async function sslChecker(req, res) {
  try {
    const { sslDetails } = await toolsService.sslChecker(req.body.domain);
    res.send({ message: "Successfully Checked", sslDetails });
  } catch (error) {
    console.log("eror => ",error);
    res.send({ message: "Fetched Error", sslDetails:"No SSL Record Found" });
  }
}

export async function dkimChecker(req, res) {
  try {
    const { dkimRecord } = await toolsService.dkimChecker(req.body.domain, req.body.selector);
    res.send({ message: "Successfully Checked", dkimRecord });
  } catch (error) {
    console.log("eror => ",error);
    res.send({ message: "Fetched Error", dkimRecord:"No DKIM Record Found" });
  }
}

export async function dkimGenerator(req, res) {
  try {
    const { dkimRecordGenerate } = await toolsService.dkimGenerator(req.body.domain, req.body.selector, req.body.keySize);
    res.send({ message: "Successfully Generated", dkimRecordGenerate });
  } catch (error) {
    console.log("eror => ",error);
    res.send({ message: "Fetched Error", dkimRecordGenerate:"Error During Generation DKIM Record" });
  }
}

export async function domainBlacklistChecker(req, res) {
  try {
    const blacklistStatus = await toolsService.domainBlacklistChecker(req.body.domain);
    res.send({ message: "Successfully Checked", blacklistStatus });
  } catch (error) {
    console.log("eror => ",error);
    res.send({ message: "Fetched Error", blacklistStatus:"Error During domain / Ip Blacklist Checking" });
  }
}

export async function dmarcGenerator(req, res) {
  try {
    const { DMARCRecord, dmarc_recored_using_bind, dmarc_recored_using_tinyDNS } = await toolsService.dmarcGenerator(req.body.domain, req.body.domainPolicyType, req.body.subDomainPolicyType, req.body.aggregateEmail, req.body.forensicEmail, req.body.reportFormat, req.body.reportingInterval, req.body.percentage, req.body.dkimIdentifierAlignment, req.body.spfIdentifierAlignment);
    res.send({ message: "Successfully Generated", DMARCRecord, dmarc_recored_using_bind, dmarc_recored_using_tinyDNS });
  } catch (error) {
    console.log("eror => ",error);
    res.send({ message: "Fetched Error", error:"Error During Dmarc Generating" });
  }
}

export async function emailVerifier(req, res) {
  try {
    const { emailCheckerResponse } = await toolsService.emailVerifier(req.body.email);
    res.send({ message: "Successfully Checked", emailCheckerResponse });
  } catch (error) {
    console.log("eror => ",error);
    res.send({ message: "Fetched Error", emailCheckerResponse : "Error During Email Verification" });
  }
}

export async function generateEmail(req, res) {
  try {
    const email = await openaiService.generateEmail(req.body.prompt);
    res.send({ message: "Successfully generated Email", email });
  } catch (error) {
    console.log("eror => ",error);
    res.send({ message: "Fetched Error", email : "Error During Email Verification" });
  }
}

export async function generateSubjectLine(req, res) {
  try {
    const subject = await openaiService.generateSubjectLine(req.body.prompt);
    res.send({ message: "Successfully generated subject Line", subject });
  } catch (error) {
    console.log("eror => ",error);
    res.send({ message: "Fetched Error", subject : "Error During Email Verification" });
  }
}

export async function analyzeSubjectLine(req, res) {
  try {
    const subject = await openaiService.analyzeSubjectLine(req.body.prompt);
    res.send({ message: "Successfully analyzed subject Line", subject });
  } catch (error) {
    console.log("eror => ",error);
    res.send({ message: "Fetched Error", subject : "Error During Email Verification" });
  }
}

export async function grammerChecker(req, res) {
  try {
    const subject = await openaiService.grammerChecker(req.body.prompt);
    res.send({ message: "Successfully analyzed subject Line", subject });
  } catch (error) {
    console.log("eror => ",error);
    res.send({ message: "Fetched Error", subject : "Error During Email Verification" });
  }
}