const proxyArray = [
  "188.42.156.240:20000",
  "188.42.156.241:20000",
  "188.42.156.242:20000",
  "188.42.156.243:20000",
  "188.42.156.244:20000",
  "188.42.156.246:20000",
  "188.42.156.247:20000",
  "188.42.156.249:20000",
  "188.42.156.250:20000",
  "188.42.156.251:20000",
  "188.42.156.252:20000",
  "188.42.156.253:20000",
  "188.42.156.254:20000",
  "188.42.156.255:20000",
  "188.42.157.1:20000",
  "188.42.157.2:20000",
  "188.42.157.3:20000",
  "188.42.157.4:20000",
  "188.42.157.5:20000",
  "188.42.157.6:20000"
].map((proxy) => {
  const [ip, port] = proxy.split(':');
  return {
    ip,
    port,
    username: process.env.SMARTPROXY_USER, 
    password: process.env.SMARTPROXY_PASS, 
  };
});

export const getRandomProxy = () => {
  const randomIndex = Math.floor(Math.random() * proxyArray.length);
  const proxy = proxyArray[randomIndex];
  const proxys = {
    protocol: 'http',
    host: proxy.ip,
    port: proxy.port,
    auth: {
      username: proxy.username,
      password: proxy.password
    }
  }
  return proxys;
};

export const getProxyForAccount = () => {
  const randomProxy = getRandomProxy();
  const proxy = `${randomProxy.protocol}://${randomProxy.host}:${randomProxy.port}`;
  return proxy;
}