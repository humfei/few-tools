const { withTheme } = require('../../../utils/theme');
const createPage = require('../aa-ledger/controller');
Page(withTheme(wx, createPage(wx, true)));
