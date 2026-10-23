const { withTheme } = require('../../../utils/theme');
const createPage = require('./controller');
Page(withTheme(wx, createPage(wx)));
