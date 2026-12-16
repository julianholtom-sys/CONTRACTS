const { invokeApp } = require("../_invoke");

module.exports = (req, res) => invokeApp(req, res, "/api/auth/login");
