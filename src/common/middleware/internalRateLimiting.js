import rateLimit from 'express-rate-limit';


const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 5, // limit each IP to 5 login requests per windowMs
    message: 'Too many login attempts from this IP, please try again later.'
});


export default loginLimiter;

export const forgotPasswordLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour window
  max: 3, // limit each IP to 5 password reset requests per hour
  keyGenerator: (req) => req.ip, // or use req.body.email if needed
  message: {
    error: {
      message:
        "Too many password reset attempts. Please try again after 1 hour.",
      description:
        "Too many password reset attempts. Please try again after 1 hour.",
    },
  },
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    res.status(429).json({
      error: {
        message:
          "Too many password reset attempts. Please try again after 1 hour.",
        description:
          "Too many password reset attempts. Please try again after 1 hour.",
      },
    });
  },
});