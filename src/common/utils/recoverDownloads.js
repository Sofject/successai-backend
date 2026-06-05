import LeadSaved from '../../leads/models/leads.saved.model.js';
import CompanySaved from '../../leads/models/company-saved.js';
import logger from './logger.js';

/**
 * Recovers stuck downloads that were interrupted by server restarts
 */
export async function recoverStuckDownloads() {
  const startTime = Date.now();
  logger.info('📊 Checking for stuck downloads to recover...');
  
  try {
    // 1. Reset leads downloads stuck in "inprogress" state
    const stuckLeads = await LeadSaved.updateMany(
      { status: "inprogress" },
      { 
        $set: { 
          status: "incomplete",
          errorMessage: "Download was interrupted by server restart" 
        }
      }
    );
    
    // 1.1 Reset leads with "no leads found" status
    const stuckNoLeadsFound = await LeadSaved.updateMany(
      { status: "No Leads found" },
      { 
        $set: { 
          status: "incomplete",
          errorMessage: "Download was stuck with 'no leads found' status" 
        }
      }
    );
    
    try {
      // Find all workspaces with incomplete downloads
      const workspaces = await LeadSaved.distinct('workspaceId', { status: "incomplete" });
      
      // For each workspace, find the oldest incomplete download and try to restart it
      for (const workspace of workspaces) {
        const oldestIncomplete = await LeadSaved.findOne({ 
          workspaceId: workspace, 
          status: "incomplete" 
        }).sort({ createdAt: 1 });
      
      }
    } catch (autoRestartError) {
      logger.error('Error during auto-restart of incomplete downloads:', autoRestartError);
    }

    // 2. Reset company downloads stuck in "inprogress" state
    const stuckCompanies = await CompanySaved.updateMany(
      { status: "inprogress" },
      { 
        $set: { 
          status: "incomplete",
          errorMessage: "Download was interrupted by server restart" 
        }
      }
    );
    
    // 4. Reset any downloads that have been stuck in "pending" state for too long (more than 1 hour)
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    
    const stalePendingLeads = await LeadSaved.updateMany(
      { 
        status: "pending", 
        createdAt: { $lt: oneHourAgo } 
      },
      { 
        $set: { 
          status: "incomplete",
          errorMessage: "Download was stuck in pending state for too long" 
        }
      }
    );
    
    const stalePendingCompanies = await CompanySaved.updateMany(
      { 
        status: "pending", 
        createdAt: { $lt: oneHourAgo } 
      },
      { 
        $set: { 
          status: "incomplete",
          errorMessage: "Download was stuck in pending state for too long" 
        }
      }
    );
    
    // 5. Also reset any downloads stuck in "waiting" state (for use bouncer verification)
    const stuckWaitingLeads = await LeadSaved.updateMany(
      { status: "waiting" },
      { 
        $set: { 
          status: "incomplete",
          errorMessage: "Download verification was interrupted by server restart" 
        }
      }
    );
    
    const totalRecovered = 
      stuckLeads.modifiedCount + 
      stuckNoLeadsFound.modifiedCount +
      stuckCompanies.modifiedCount + 
      stalePendingLeads.modifiedCount + 
      stalePendingCompanies.modifiedCount + 
      stuckWaitingLeads.modifiedCount;
      
    const elapsed = Date.now() - startTime;
    
    if (totalRecovered > 0) {
      logger.info(`✅ Recovery complete! Reset ${totalRecovered} stuck downloads in ${elapsed}ms`);
    } else {
      logger.info(`✅ No stuck downloads found. Check completed in ${elapsed}ms`);
    }
    
    return {
      recovered: totalRecovered,
      details: {
        leads: {
          inProgress: stuckLeads.modifiedCount,
          noLeadsFound: stuckNoLeadsFound.modifiedCount,
          pendingStale: stalePendingLeads.modifiedCount,
          waiting: stuckWaitingLeads.modifiedCount
        },
        companies: {
          inProgress: stuckCompanies.modifiedCount,
          pendingStale: stalePendingCompanies.modifiedCount
        }
      }
    };
  } catch (error) {
    logger.error('❌ Error recovering stuck downloads:', error);
    return { 
      recovered: 0,
      error: error.message
    };
  }
}

export default recoverStuckDownloads;
