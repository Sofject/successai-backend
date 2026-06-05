export const EmailErrorOrigin = {
  Recipient: 'recipient',
  Sender: 'sender',
  Unknown: 'unknown',
};

export const BounceType = {
  SoftBounce: 'Soft Bounce',
  HardBounce: 'Hard Bounce',
  Success: 'Success',
  Unknown: 'Unknown',
};

export const EMAIL_ERROR_CODES = {
  '200': {
    error: 'Nonstandard Success Response',
    description:
      'Nonstandard success response, the message was accepted successfully.',
    bounceType: BounceType.Success,
    origin: EmailErrorOrigin.Sender,
  },
  '211': {
    error: 'System Status or System Help Reply',
    description: 'System status or system help reply.',
    bounceType: BounceType.SoftBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '214': {
    error: 'Help Message',
    description: 'A help message for a human reader follows.',
    bounceType: BounceType.SoftBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '220': {
    error: 'Service Ready',
    description: 'The server is ready to accept a new connection.',
    bounceType: BounceType.SoftBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '221': {
    error: 'Service Closing Transmission Channel',
    description: 'The server is closing the transmission channel.',
    bounceType: BounceType.SoftBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '235': {
    error: 'Authentication Successful',
    description: 'Authentication succeeded.',
    bounceType: BounceType.Success,
    origin: EmailErrorOrigin.Sender,
  },
  '250': {
    error: 'Requested Mail Action Okay, Completed',
    description: 'The requested action was completed successfully.',
    bounceType: BounceType.Success,
    origin: EmailErrorOrigin.Sender,
  },
  '251': {
    error: 'User Not Local; Will Forward',
    description:
      'The recipient is not local to the server, but the server will accept and forward the message.',
    bounceType: BounceType.SoftBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '252': {
    error: 'Cannot VRFY User, But Will Accept Message',
    description:
      'The server cannot verify the user, but will accept the message and attempt delivery.',
    bounceType: BounceType.SoftBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '334': {
    error: 'Authentication Challenge',
    description: 'The server is ready to accept authentication credentials.',
    bounceType: BounceType.Unknown,
    origin: EmailErrorOrigin.Sender,
  },
  '354': {
    error: 'Start Mail Input',
    description:
      'The server has acknowledged the command and is ready for the message body.',
    bounceType: BounceType.Unknown,
    origin: EmailErrorOrigin.Sender,
  },
  '420': {
    error: 'Timeout Connection Problem',
    description:
      'There was a timeout connection problem; the server did not receive a response.',
    bounceType: BounceType.SoftBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '421': {
    error: 'Service Not Available, Closing Transmission Channel',
    description: 'The server is shutting down the connection. Try again later.',
    bounceType: BounceType.SoftBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '432': {
    error: 'Password Transition Needed',
    description: 'A password transition is needed; the account has expired.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '440': {
    error: 'Connection Lost',
    description: 'The connection was lost due to server error or timeout.',
    bounceType: BounceType.SoftBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '450': {
    error: 'Requested Mail Action Not Taken: Mailbox Unavailable',
    description:
      'The mailbox is unavailable (e.g., it is locked). Try again later.',
    bounceType: BounceType.SoftBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '451': {
    error: 'Requested Action Aborted: Local Error in Processing',
    description: 'The server encountered a temporary error. Try again later.',
    bounceType: BounceType.SoftBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '452': {
    error: 'Requested Action Not Taken: Insufficient System Storage',
    description: 'The server has insufficient storage to complete the request.',
    bounceType: BounceType.SoftBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '455': {
    error: 'Server Unable to Accommodate Parameters',
    description: 'The server cannot process the command at this time.',
    bounceType: BounceType.SoftBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '500': {
    error: 'Syntax Error, Command Unrecognized',
    description:
      'The server could not recognize the command due to a syntax error.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '501': {
    error: 'Syntax Error in Parameters or Arguments',
    description:
      'The command was not accepted because of a syntax error in the parameters or arguments.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '502': {
    error: 'Command Not Implemented',
    description: 'The command is not implemented by the server.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '503': {
    error: 'Bad Sequence of Commands',
    description: 'The commands were sent in an incorrect sequence.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '504': {
    error: 'Command Parameter Not Implemented',
    description: 'A command parameter is not implemented by the server.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '520': {
    error: 'Policy Violation',
    description: 'The message was denied due to server policy restrictions.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '521': {
    error: 'Domain Does Not Accept Mail',
    description: 'The domain does not accept mail.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '523': {
    error: 'Encryption Required for Requested Authentication Mechanism',
    description:
      'Encryption is required to use the requested authentication mechanism.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '530': {
    error: 'Authentication Required',
    description: 'Authentication is required to send mail.',
    bounceType: BounceType.SoftBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '535': {
    error: 'Authentication Failed',
    description: 'Authentication credentials invalid.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '538': {
    error: 'Encryption Required for Authentication',
    description: 'Encryption must be used before authentication.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '541': {
    error: 'Message Rejected by Recipient Server',
    description: "The message was rejected by the recipient's server.",
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '550': {
    error: 'Requested Action Not Taken: Mailbox Unavailable',
    description: 'The mailbox does not exist or is not accepting messages.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '551': {
    error: 'User Not Local; Please Try Forwarding',
    description: 'The recipient is not local to the server.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '552': {
    error: 'Requested Mail Action Aborted: Exceeded Storage Allocation',
    description: "The recipient's mailbox has exceeded its storage allocation.",
    bounceType: BounceType.SoftBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '553': {
    error: 'Requested Action Not Taken: Mailbox Name Not Allowed',
    description: 'The mailbox name is invalid.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '554': {
    error: 'Transaction Failed',
    description: 'The transaction failed for unspecified reasons.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '554.5.7.1': {
    error: 'Delivery Not Authorized, Message Refused',
    description: 'The message was refused due to security policies.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '555': {
    error: 'Invalid Mailbox Name Syntax',
    description: 'The mailbox name is invalid.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '556': {
    error: 'Domain Does Not Accept Mail',
    description: 'The domain does not accept mail.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '571': {
    error: 'Delivery Not Authorized, Message Refused',
    description: 'The recipient server denied relay access.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '5.1.0': {
    error: 'Other Address Status',
    description: 'An address error not covered by any other code.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '5.1.1': {
    error: 'Bad Destination Mailbox Address',
    description: 'The mailbox specified in the address does not exist.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '5.1.2': {
    error: 'Bad Destination System Address',
    description:
      'The destination system specified in the address does not exist or is incapable of accepting mail.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '5.1.3': {
    error: 'Bad Destination Mailbox Address Syntax',
    description: 'The destination mailbox address is syntactically incorrect.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '5.1.4': {
    error: 'Destination Mailbox Address Ambiguous',
    description: 'The destination mailbox address is ambiguous.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '5.1.5': {
    error: 'Destination Address Valid',
    description: 'The destination address is valid.',
    bounceType: BounceType.Success,
    origin: EmailErrorOrigin.Recipient,
  },
  '5.1.6': {
    error: 'Destination Mailbox Has Moved, No Forwarding Address',
    description:
      "The recipient's mailbox has moved and the forwarding address is unknown.",
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '5.1.7': {
    error: "Bad Sender's Mailbox Address Syntax",
    description: "The sender's mailbox address is syntactically incorrect.",
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '5.1.8': {
    error: "Bad Sender's System Address",
    description: "The sender's system address is invalid.",
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '5.2.0': {
    error: 'Mailbox Disabled',
    description: 'The mailbox exists but is not accepting messages.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '5.2.1': {
    error: 'Mailbox Disabled, Not Accepting Messages',
    description:
      "The recipient's mailbox is disabled and not accepting messages.",
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '5.2.2': {
    error: 'Mailbox Full',
    description: 'The mailbox is full and cannot accept new messages.',
    bounceType: BounceType.SoftBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '5.2.3': {
    error: 'Message Length Exceeds Administrative Limit',
    description: 'The message length exceeds the administrative limit.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '5.2.4': {
    error: 'Mailing List Expansion Problem',
    description: 'A problem occurred during mailing list expansion.',
    bounceType: BounceType.SoftBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '5.3.0': {
    error: 'Other or Undefined Mail System Status',
    description: 'The mail system encountered an unspecified error.',
    bounceType: BounceType.SoftBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '5.3.1': {
    error: 'Mail System Full',
    description: 'The mail system storage has reached its capacity.',
    bounceType: BounceType.SoftBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '5.3.2': {
    error: 'System Not Accepting Network Messages',
    description: 'The system is not accepting network messages.',
    bounceType: BounceType.SoftBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '5.3.3': {
    error: 'System Not Capable of Selected Features',
    description: 'The system cannot support the features specified.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '5.3.4': {
    error: 'Message Too Big for System',
    description:
      "The message exceeds the size limit of the recipient's system.",
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '5.4.0': {
    error: 'Other or Undefined Network or Routing Status',
    description:
      'The networking or routing system encountered an unspecified error.',
    bounceType: BounceType.SoftBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '5.4.1': {
    error: 'No Answer From Host',
    description: "The recipient's server is not responding.",
    bounceType: BounceType.SoftBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '5.4.2': {
    error: 'Bad Connection',
    description: "The connection to the recipient's server was lost.",
    bounceType: BounceType.SoftBounce,
    origin: EmailErrorOrigin.Recipient,
  },
  '5.4.3': {
    error: 'Routing Server Failure',
    description:
      'The routing server failed while attempting to route the message.',
    bounceType: BounceType.SoftBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '5.4.4': {
    error: 'Unable to Route',
    description: 'The server was unable to route the message.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '5.4.5': {
    error: 'Network Congestion',
    description: 'The message was delayed due to network congestion.',
    bounceType: BounceType.SoftBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '5.4.6': {
    error: 'Routing Loop Detected',
    description: 'A routing loop was detected during message delivery.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '5.4.7': {
    error: 'Delivery Time Expired',
    description: 'The message delivery time has expired.',
    bounceType: BounceType.SoftBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '5.5.0': {
    error: 'Other or Undefined Protocol Status',
    description: 'The mail delivery protocol encountered an unspecified error.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '5.5.1': {
    error: 'Invalid Command',
    description: 'The server received an invalid command.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '5.5.2': {
    error: 'Syntax Error',
    description: 'A syntax error was detected in the command.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '5.5.3': {
    error: 'Too Many Recipients',
    description: 'The message has too many recipients.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '5.5.4': {
    error: 'Invalid Command Arguments',
    description: 'The command arguments are not valid.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '5.5.5': {
    error: 'Wrong Protocol Version',
    description: 'The protocol version is not supported.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '5.6.0': {
    error: 'Other or Undefined Media Error',
    description: 'A media error has occurred.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '5.6.1': {
    error: 'Media Not Supported',
    description: 'The media type is not supported by the server.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '5.6.2': {
    error: 'Conversion Required and Prohibited',
    description: 'Message conversion is required but prohibited.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '5.6.3': {
    error: 'Conversion Required but Not Supported',
    description: 'Message conversion required but not supported.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '5.6.5': {
    error: 'Conversion Failed',
    description: 'Message conversion failed.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '5.7.0': {
    error: 'Other or Undefined Security Status',
    description: 'A security-related issue prevented message delivery.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '5.7.1': {
    error: 'Delivery Not Authorized, Message Refused',
    description: 'The sender is not authorized to send to the destination.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '5.7.2': {
    error: 'Mailing List Expansion Prohibited',
    description:
      'The sender is not authorized to send a message to the mailing list.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '5.7.3': {
    error: 'Security Conversion Required but Not Possible',
    description:
      'A conversion from one secure messaging protocol to another was required but not possible.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '5.7.4': {
    error: 'Security Features Not Supported',
    description: 'Required security features are not supported.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '5.7.5': {
    error: 'Cryptographic Failure',
    description: 'A cryptographic failure occurred during message delivery.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '5.7.6': {
    error: 'Cryptographic Algorithm Not Supported',
    description: 'The cryptographic algorithm is not supported.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
  '5.7.7': {
    error: 'Message Integrity Failure',
    description: 'Message integrity check failed.',
    bounceType: BounceType.HardBounce,
    origin: EmailErrorOrigin.Sender,
  },
};

export function getEmailErrorDetails(responseCode = '') {
  if (!responseCode) {
    return {
      error: 'Unknown Error',
      description: 'No description available.',
      bounceType: BounceType.Unknown,
      origin: EmailErrorOrigin.Unknown,
    };
  }

  const codeString = String(responseCode);

  // Try enhanced code first (5.2.1) for accurate origin, then fall back to basic code (550)
  const enhancedCodeMatch = codeString.match(/\b(5\.\d+\.\d+)\b/);
  if (enhancedCodeMatch && EMAIL_ERROR_CODES[enhancedCodeMatch[1]]) {
    return EMAIL_ERROR_CODES[enhancedCodeMatch[1]];
  }

  const basicCodeMatch = codeString.match(/^(\d{3})/);
  const basicCode = basicCodeMatch ? basicCodeMatch[1] : codeString;

  return (
    EMAIL_ERROR_CODES[basicCode] || {
      error: 'Unknown Error',
      description: 'No description available.',
      bounceType: BounceType.Unknown,
      origin: EmailErrorOrigin.Unknown,
    }
  );
}
