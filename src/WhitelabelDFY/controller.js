import * as DFYSetupServices from "./service.js";

export async function searchDomain(req, res) {
  try {
    const data = await DFYSetupServices.searchDomainServices(req, res);
    if (data) {
      return res.send({ data, success: true });
    }
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
}

export async function searchDomainRDAP(req, res) {
  try {
    const data = await DFYSetupServices.searchDomainRDAP(req, res);
    if (data) {
      return res.send({ data, success: true });
    }
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
}

export async function placeOrderOfDFYSetup(req, res) {
  try {
    await DFYSetupServices.placeOrderOfDFYService(req, res);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
}

export async function getOrders(req, res) {
  try {
    await DFYSetupServices.getOrdersService(req, res);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
}

export async function updateOrderStatus(req, res) {
  try {
    await DFYSetupServices.updateOrderStatusService(req,res);
  }catch (error) {
    if (!res.headersSent) {
      res.status(500).json({ message: error.message });
    }
  }
}

export async function getPartnerAndSubUsersDropdownData(req, res) {
  try {
    await DFYSetupServices.getPartnerAndSubUsersDropdownData(req, res);
  } catch (error) {
    if (!res.headersSent) {
      res.status(500).json({ message: error.message });
    }
  }
}

export async function cancelOrder(req, res) {
  try {
    await DFYSetupServices.cancelOrder(req, res);
  } catch (error) {
    if (!res.headersSent) {
      res.status(500).json({ message: error.message });
    }
  }
}

export async function getDomainsByOrderId(req, res) {
  try {
    await DFYSetupServices.getDomainsByOrderId(req, res);
  } catch (error) {
    if (!res.headersSent) {
      res.status(500).json({ message: error.message });
    }
  }
}

export async function getSubUsersDomainsData(req, res) {
  try {
    await DFYSetupServices.getSubUsersDomainsData(req, res);
  } catch (error) {
    if (!res.headersSent) {
      res.status(500).json({ message: error.message });
    }
  }
}

export async function generateInvoice(req, res) {
  try {
    await DFYSetupServices.generateInvoice(req, res);
  } catch (error) {
    if (!res.headersSent) {
      const status = error.name === 'ValidationError' ? 400 : 500;
      res.status(status).json({
        status: false,
        message: error.message || 'Invoice generation failed'
      });
    }
  }
}

export async function getInvoiceData(req, res) {
  try {
    await DFYSetupServices.getInvoiceData(req, res);
  } catch (error) {
    if (!res.headersSent) {
      const status = error.name === 'ValidationError' ? 400 : 500;
      res.status(status).json({
        status: false,
        message: error.message || 'Invoice generation failed'
      });
    }
  }
}