import dns from 'dns';
import util from 'util';
import tls from 'tls';
import forge from 'node-forge';
import emailValidator from 'email-validator';
import https from 'https';
import net from 'net';
import disposableDomains from 'disposable-email-domains/index.json' with { type: "json" };


const resolve = util.promisify(dns.resolve);
const resolveCname = util.promisify(dns.resolveCname);
const resolveMx = util.promisify(dns.resolveMx);

const dnsblServices = [
  'zen.spamhaus.org',
  'bl.spamcop.net',
  'b.barracudacentral.org',
  'dnsbl.sorbs.net',
  'list.dsbl.org'
];

export async function cnameLookUP(domainDetails) {
  try {
    const cnameRecords = await resolveCname('www.' + domainDetails);
    return {cnameRecords};
  } catch (cnameError) {
    if (cnameError.code === 'ENODATA') {
      console.warn(`No CNAME record found for domain ${domainDetails}`);
    } else if (cnameError.code === 'ENOTFOUND') {
      console.warn(`Domain not found for CNAME query: ${domainDetails}`);
    } else {
      console.error('Error fetching CNAME record:', cnameError);
    }
  }
}


export async function spfChecker(domain, ip) {
  try {
    const txtRecords = await resolve(domain, 'TXT');
    const spfRecord = txtRecords.find(record => record.join('').startsWith('v=spf1'));
    return {spfRecord};
  } catch (error) {
      console.error('Error in spf checker:', error);
  }
}

export async function dmarcChecker(domain) {
  try {
    const dmarcRecord = await resolve(`_dmarc.${domain}`, 'TXT');
    return {dmarcRecord};
  } catch (error) {
    console.error('Error in dmarc checker:', error);
  }
}

export async function sslChecker(domain) {
  try {
    // Get SSL details
    const sslData = await getSSLDetails(domain);

    // Get Server Type
    const serverType = await getServerType(domain);

    const sslDetails = {sslDetails:sslData,serverType:serverType}
    return {
      sslDetails
    };
  } catch (error) {
    console.error('Error in ssl checker:', error);
  }
}

export async function dkimChecker(domain, selector='default') {
  
  try {
      const dkimRecord = await resolve(`${selector}._domainkey.${domain}`, 'TXT');
      return {dkimRecord};
    } catch (dkimError) {
      if (dkimError.code === 'ENOTFOUND') {
        console.warn(`DKIM record not found for selector 'default' on domain ${domain}`);
      } else {
        console.error('Error fetching DKIM record:', dkimError);
      }
  }
}

export async function dkimGenerator(domain, selector, keySize) {
  try {
    // Generate RSA key pair
    const keys = forge.pki.rsa.generateKeyPair(Number(keySize));
  
    // Convert the public key to PEM format
    const publicKey = forge.pki.publicKeyToPem(keys.publicKey);
    const privateKey = forge.pki.privateKeyToPem(keys.privateKey)
  
    // Format the public key for DNS TXT record (remove headers and newlines)
    const publicKeyWithOutComment = publicKey
      .replace(/-----BEGIN PUBLIC KEY-----/g, '')
      .replace(/-----END PUBLIC KEY-----/g, '');
      // .replace(/\n/g, '');
  
    // Create the DKIM record
    const generatedRecordDomainDetials = `${selector}._domainkey.${domain}`;
    const generatedDkimRecord = `v=DKIM1; p=${publicKeyWithOutComment}`;

    const dkimRecordGenerate = [{publicKey:publicKey,privateKey:privateKey,generatedDkimRecord:generatedDkimRecord,generatedRecordDomainDetials:generatedRecordDomainDetials}];
  
    return {dkimRecordGenerate};
  } catch (error) {
    console.error('Error in DKIM record generator:', error);
  }
}

function getSSLDetails(domain) {
  return new Promise((resolve, reject) => {
    const socket = tls.connect(443, domain, { servername: domain }, () => {
      const certificate = socket.getPeerCertificate();
      if (certificate) {
        resolve({
          subject: certificate.subject,
          issuer: certificate.issuer,
          valid_from: certificate.valid_from,
          valid_to: certificate.valid_to,
        });
      } else {
        reject(new Error('Could not retrieve SSL certificate'));
      }
      socket.end();
    });

    socket.on('error', (err) => {
      reject(err);
    });
  });
}

function getServerType(domain) {
  return new Promise((resolve, reject) => {
    const options = {
      method: 'HEAD', // Only retrieve headers
      host: domain,
      port: 443,
      path: '/',
    };

    const req = https.request(options, (res) => {
      const serverType = res.headers['server'];
      resolve(serverType || 'Unknown');
    });

    req.on('error', (err) => {
      reject(err);
    });

    req.end();
  });
}

export async function domainBlacklistChecker(domain) {
  try {
    // Check if the domain is blacklisted
    const blacklistStatus = await checkBlacklistStatus(domain);
    return {blacklistStatus};
  } catch (error) {
    console.error('Error in domain blacklist checker:', error);
  }
}

async function checkBlacklistStatus(domain) {
  const domainIP = await resolve(domain, 'A');
  const reversedIP = domainIP[0].split('.').reverse().join('.');

  const results = await Promise.all(
    dnsblServices.map(service => {
      const query = `${reversedIP}.${service}`;
      const startTime = Date.now(); 

      return new Promise((resolve) => {
        dns.resolve(query, 'A', (error, addresses) => {
          const responseTime = Date.now() - startTime;
          if (error && error.code !== 'ENOTFOUND') {
            resolve({ service, listed: false,responseTime, error: error.message });
          } else if (addresses && addresses.length > 0) {
            resolve({ service, listed: true,responseTime, addresses });
          } else {
            resolve({ service, listed: false,responseTime });
          }
        });
      });
    })
  );

  return results;
}

export async function emailVerifier(email) {
  try {
    const emailCheckerResponse = await checkEmail(email);
    return { emailCheckerResponse };
  } catch (error) {
    console.error('Error in domain blacklist checker:', error);
    return { isValidData: false, error: 'Internal server error' };
  }
}

async function checkEmail(email) {
  const domain = email.split('@')[1];
  let isValidData = true;

  // Check for MX records
  let mxRecords;
  try {
    mxRecords = await resolveMx(domain);
  } catch (err) {
    isValidData = false;
    return {
      serverStatus: {
        status: "Invalid",
        reason: "MX Records are not present for the domain."
      }
    };
  }

  if (mxRecords.length === 0) {
    isValidData = false;
    return {
      serverStatus: {
        status: "Invalid",
        reason: "No MX Records found for the domain."
      }
    };
  }

  // Validate email format
  const isValidEmail = validateEmail(email);
  isValidData = isValidEmail.status === "Invalid" && false;

  // Check for disposable email
  const isDisposiableEmail = checkDisposableEmail(domain);
  isValidData = isDisposiableEmail.status === "Invalid" && false;

  // Check if email can receive emails
  const canConnect = await canConnectToMailServer(mxRecords[0].exchange, email);
  isValidData = !canConnect && false; 
  const emailStatus = canConnect
    ? { status: "valid", reason: 'This email address exists and can receive emails.' }
    : { status: "InValid", reason: 'This email address doesn\'t exist and cannot receive emails.' };

  return {
    isValidEmail,
    isDisposiableEmail,
    serverStatus: { status: "valid", reason: "MX Records are present." },
    emailStatus,
    isValidData
  };
}

const validateEmail = (email) => {
  return emailValidator.validate(email)
    ? { status: "valid", reason: 'Valid email syntax' }
    : { status: "Invalid", reason: 'Invalid email syntax' };
};

const checkDisposableEmail = (domain) => {
  return disposableDomains.includes(domain)
    ? { status: "InValid", reason: 'Email is from a known disposable domain' }
    : { status: "valid", reason: 'The provided email doesn\'t have a disposable domain' };
};

// Helper to check if can connect to mail server
const canConnectToMailServer = (mxServer, email) => {
  return new Promise((resolve) => {
    let emailExists = false;
    const socket = net.createConnection(25, mxServer);

    // Set timeout to a lower value for faster failure handling (5 seconds)
    socket.setTimeout(4500);

    socket.once('connect', () => {
      // Send HELO command first
      socket.write('HELO example.com\r\n');
    });

    socket.on('data', (data) => {
      const response = data.toString();

      // Check the server's response and act accordingly
      if (response.startsWith('220')) {
        // After successful HELO, send MAIL FROM
        socket.write('MAIL FROM:<test@example.com>\r\n');
      } else if (response.includes('250 OK') && response.includes('MAIL FROM')) {
        // After MAIL FROM success, send RCPT TO command
        socket.write(`RCPT TO:<${email}>\r\n`);
      } else if (response.includes('250 OK') && response.includes('RCPT TO')) {
        // Email exists
        emailExists = true;
        socket.end();
      } else if (response.includes('550')) {
        // Email does not exist
        emailExists = false;
        socket.end();
      }
    });

    socket.once('end', () => {
      resolve(emailExists);
    });

    socket.once('error', () => {
      resolve(false);
    });

    socket.once('timeout', () => {
      socket.end();
      resolve(false);
    });
  });
};
