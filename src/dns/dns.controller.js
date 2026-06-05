import HttpErrors from 'http-errors';
import * as dnsService from './dns.service.js';

export async function vitals(req, res) {
  const { accounts, domains } = req.body;
  // Accept either an array of { email } objects or a plain array of domain strings
  const accountsData = domains ? domains.map(d => ({ email: `check@${d}` })) : accounts;
  const dnsRecord = await dnsService.vitals(accountsData);
  res.send({ dnsRecord });
}

export async function getWorkspaceDomains(req, res) {
  const { workspaceId } = req.query;
  if (!workspaceId) throw new HttpErrors.BadRequest('workspaceId required');
  if (workspaceId.toString() !== req.workspace?._id?.toString()) throw new HttpErrors.Forbidden('Cannot access this workspace');
  const domains = await dnsService.getWorkspaceDomains(workspaceId);
  res.json({ domains });
}

export async function applyDnsErrors(req, res) {
  const { workspaceId, failingDomains, passingDomains } = req.body;
  if (!workspaceId) throw new HttpErrors.BadRequest('workspaceId required');
  if (workspaceId.toString() !== req.workspace?._id?.toString()) throw new HttpErrors.Forbidden('Cannot access this workspace');
  if (!Array.isArray(failingDomains) || !Array.isArray(passingDomains)) throw new HttpErrors.BadRequest('failingDomains and passingDomains must be arrays');
  const result = await dnsService.applyDnsAccountErrors(workspaceId, failingDomains, passingDomains);
  res.json(result);
}

export async function checkDns(req, res) {
  const { hostname } = req.body
  const check = await dnsService.checkDns(hostname)
  res.send(check)

}

export async function checkSSL(req, res) {
  const { hostname } = req.body
  const ssl = await dnsService.checkSSL(hostname)
  res.send({
    ssl,
  })

}

export async function checkSSLApproval(req, res) {
  res.sendStatus(200);
}

export async function checkDomainValidation(req, res) {
  const { domain } = req.query;
  
  if (!domain) {
    return res.status(403).json({ valid: false, error: 'Domain parameter is required' });
  }
  
  try {
    const isDomainValid = await dnsService.validateDomain(domain);
    if (isDomainValid) {
      res.status(200).json({ valid: true });
    } else {
      res.status(403).json({ valid: false });
    }
  } catch (error) {
    res.status(403).json({ valid: false, error: error.message });
  }
}
