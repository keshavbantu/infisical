package accounts_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/Infisical/infisical/tests/clients/api"
	"github.com/Infisical/infisical/tests/fakes/license"
	"github.com/Infisical/infisical/tests/fixture/pam"
	"github.com/Infisical/infisical/tests/harness"
	"github.com/Infisical/infisical/tests/internal/apierr"
	"github.com/stretchr/testify/require"
)

const webAppNotOnPlan = "Web app PAM accounts are not available on your current plan. Please upgrade to continue."

type webAppEnv struct {
	tn     *harness.Tenant
	folder pam.Folder
	tmpl   pam.Template
}

func newWebAppEnv(t *testing.T, opts ...harness.TenantOption) webAppEnv {
	t.Helper()
	tn := harness.From(t).NewTenant(t, opts...)
	gw := pam.NewOfflineGateway(t, tn)
	return webAppEnv{tn: tn, folder: pam.NewFolder(t, tn), tmpl: pam.NewTemplate(t, tn, gw, pam.OfType("web-app"))}
}

func (e webAppEnv) body(name string, connection map[string]any) map[string]any {
	return map[string]any{
		"name":              name,
		"folderId":          e.folder.ID,
		"templateId":        e.tmpl.ID,
		"connectionDetails": connection,
		"credentials":       map[string]any{"username": "ops", "password": "hunter2"},
	}
}

func createWebApp(t *testing.T, p *harness.Principal, body map[string]any) *api.CreateWebAppPamAccountResponse {
	t.Helper()
	res, err := p.API.CreateWebAppPamAccountWithBodyWithResponse(t.Context(), jsonType, pam.JSONBody(t, body))
	require.NoError(t, err)
	return res
}

func TestPamAccount_WebApp(t *testing.T) {
	t.Parallel()

	t.Run("should create a web app account and keep its URL and allowed hosts", func(t *testing.T) {
		t.Parallel()

		// Setup
		e := newWebAppEnv(t)
		name := accountName()

		// Action
		res := createWebApp(t, e.tn.Admin, e.body(name, map[string]any{
			"url":          "https://grafana.internal.example:3000/d/home",
			"allowedHosts": "sso.example.com:443\n[::1]:8080",
		}))

		// Assert
		require.NotNilf(t, res.JSON200, "creating returned %d: %s", res.StatusCode(), apierr.Body(res.Body))
		got := getAccount(t, e.tn.Admin, res.JSON200.Account.Id)
		require.Equal(t, "web-app", got.AccountType)
		require.Equal(t, "https://grafana.internal.example:3000/d/home", got.ConnectionDetails["url"])
		require.Equal(t, []any{"sso.example.com:443", "[::1]:8080"}, got.ConnectionDetails["allowedHosts"])
		require.Equal(t, map[string]any{"username": "ops"}, got.Credentials)
	})

	t.Run("should refuse a web app account when the plan has no enterprise PAM accounts and create nothing", func(t *testing.T) {
		t.Parallel()

		// Setup
		e := newWebAppEnv(t, harness.WithPlan(license.Enterprise().Without(license.EnterprisePAMAccount)))

		// Action
		res := createWebApp(t, e.tn.Admin, e.body(accountName(), map[string]any{"url": "https://app.example.com"}))

		// Assert
		pam.RequireRefused(t, http.StatusBadRequest, webAppNotOnPlan, res)
		require.Empty(t, accountNames(t, e.tn.Admin, e.folder))
	})

	refusals := []struct {
		name       string
		connection map[string]any
		path       []any
		message    string
	}{
		{"a URL that isn't http or https", map[string]any{"url": "ftp://files.example.com"},
			[]any{"connectionDetails", "url"},
			"The URL must start with http:// or https://"},
		{"a URL with a username and password in it", map[string]any{"url": "https://ops:secret@app.example.com"},
			[]any{"connectionDetails", "url"},
			"The URL can't contain a username or password. Enter them in the account's credentials instead."},
		{"an allowed host without a port", map[string]any{"url": "https://app.example.com", "allowedHosts": []string{"sso.example.com"}},
			[]any{"connectionDetails", "allowedHosts", float64(0)},
			"'sso.example.com' isn't a host:port. Use a hostname or IP with a port, like sso.example.com:443 or [::1]:8080."},
	}
	for _, tc := range refusals {
		t.Run("should refuse "+tc.name+" and create nothing", func(t *testing.T) {
			t.Parallel()

			// Setup
			e := newWebAppEnv(t)

			// Action
			res := createWebApp(t, e.tn.Admin, e.body(accountName(), tc.connection))

			// Assert
			pam.RequireStatus(t, http.StatusUnprocessableEntity, res)
			var got struct {
				Message []struct {
					Message string `json:"message"`
					Path    []any  `json:"path"`
				} `json:"message"`
			}
			require.NoError(t, json.Unmarshal(res.Body, &got))
			require.Len(t, got.Message, 1)
			require.Equal(t, tc.message, got.Message[0].Message)
			require.Equal(t, tc.path, got.Message[0].Path)
			require.Empty(t, accountNames(t, e.tn.Admin, e.folder))
		})
	}

	t.Run("should refuse opening a web app account from the CLI and start no session", func(t *testing.T) {
		t.Parallel()

		// Setup
		e := newWebAppEnv(t)
		name := accountName()
		created := createWebApp(t, e.tn.Admin, e.body(name, map[string]any{"url": "https://app.example.com"}))
		require.NotNilf(t, created.JSON200, "creating returned %d: %s", created.StatusCode(), apierr.Body(created.Body))

		// Action
		res, err := e.tn.Admin.API.PamAccountAccessWithBodyWithResponse(t.Context(), jsonType,
			pam.JSONBody(t, map[string]any{"path": e.folder.Name + "/" + name}))
		require.NoError(t, err)

		// Assert
		pam.RequireRefused(t, http.StatusBadRequest,
			"'"+name+"' is a web app, which the CLI can't open. Open it in the browser from the Infisical dashboard instead.", res)
		sessions, err := e.tn.Admin.API.ListPamSessionsWithResponse(t.Context(), nil)
		require.NoError(t, err)
		pam.RequireStatus(t, http.StatusOK, sessions)
		require.Empty(t, sessions.JSON200.Sessions)
	})
}
