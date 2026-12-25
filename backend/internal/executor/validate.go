package executor

import (
	"fmt"
	"regexp"
	"slices"
	"strings"
)

const (
	minSecretLength = 8
	maxSecretLength = 128
)

var (
	usernameRe      = regexp.MustCompile(`^[a-z][a-z0-9]{2,15}$`)
	subdomainRe     = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,30}[a-z0-9])?$`)
	baseDomainRe    = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$`)
	containerNameRe = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9-]{0,62}$`)
	dbSuffixRe       = regexp.MustCompile(`^[a-z0-9_]{1,16}$`)
	dbIdentifierRe   = regexp.MustCompile(`^[a-z0-9_]{1,32}$`)
	docrootSubpathRe = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,63}$`)
	gitRepoRe        = regexp.MustCompile(`^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$`)
	gitBranchRe      = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$`)
	cronSparkRe      = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9:_-]{0,63}$`)
	cronPHPScriptRe  = regexp.MustCompile(`^[a-zA-Z0-9._/-]{1,160}\.php$`)

	supportedPHPSet = map[string]struct{}{
		"8.2": {},
		"8.3": {},
		"8.4": {},
	}

	reservedUsernames = map[string]struct{}{
		"root":      {},
		"admin":     {},
		"www-data":  {},
		"ubuntu":    {},
		"pma":       {},
		"panel":     {},
		"system":    {},
		"mysql":     {},
		"nobody":    {},
		"sftponly":  {},
		"hosting":   {},
		"hostpanel": {},
	}

	reservedSubdomains = map[string]struct{}{
		"www":        {},
		"pma":        {},
		"phpmyadmin": {},
		"admin":      {},
		"panel":      {},
		"api":        {},
		"mail":       {},
		"ftp":        {},
		"sftp":       {},
		"terminal":   {},
	}

	reservedDBIdentifiers = map[string]struct{}{
		"mysql":              {},
		"information_schema": {},
		"performance_schema": {},
		"sys":                {},
		"root":               {},
		"phpmyadmin":         {},
		"panel_admin":        {},
		"mariadb":            {},
	}

	controllableServices = map[string]struct{}{
		"apache2":    {},
		"php8.2-fpm": {},
		"php8.3-fpm": {},
		"php8.4-fpm": {},
	}

	readOnlyServices = map[string]struct{}{
		"mariadb": {},
		"mysql":   {},
		"ssh":     {},
	}

	serviceActions = map[string]struct{}{
		"reload":  {},
		"restart": {},
	}
)

func ValidateUsername(username string) error {
	if !usernameRe.MatchString(username) {
		return fmt.Errorf("%w: username must match ^[a-z][a-z0-9]{2,15}$", ErrInvalidInput)
	}
	if _, reserved := reservedUsernames[username]; reserved {
		return fmt.Errorf("%w: username %q is reserved", ErrInvalidInput, username)
	}
	return nil
}

func ValidateSubdomain(subdomain string) error {
	if !subdomainRe.MatchString(subdomain) {
		return fmt.Errorf("%w: subdomain must match ^[a-z0-9]([a-z0-9-]{0,30}[a-z0-9])?$", ErrInvalidInput)
	}
	if _, reserved := reservedSubdomains[subdomain]; reserved {
		return fmt.Errorf("%w: subdomain %q is reserved", ErrInvalidInput, subdomain)
	}
	return nil
}

func ValidatePHPVersion(version string, enabled []string) error {
	if _, ok := supportedPHPSet[version]; !ok {
		return fmt.Errorf("%w: unsupported PHP version %q", ErrInvalidInput, version)
	}
	if len(enabled) > 0 && !slices.Contains(enabled, version) {
		return fmt.Errorf("%w: PHP version %q is not enabled", ErrInvalidInput, version)
	}
	return nil
}

func ValidateBaseDomain(domain string) error {
	if !baseDomainRe.MatchString(domain) {
		return fmt.Errorf("%w: invalid base domain %q", ErrInvalidInput, domain)
	}
	return nil
}

func ValidateContainerName(name string) error {
	if !containerNameRe.MatchString(name) {
		return fmt.Errorf("%w: invalid LXD container name %q", ErrInvalidInput, name)
	}
	return nil
}

func ValidateDBSuffix(suffix string) error {
	if !dbSuffixRe.MatchString(suffix) {
		return fmt.Errorf("%w: db suffix must match ^[a-z0-9_]{1,16}$", ErrInvalidInput)
	}
	return nil
}

func ValidateDBIdentifier(ident string) error {
	if !dbIdentifierRe.MatchString(ident) {
		return fmt.Errorf("%w: database identifier must match ^[a-z0-9_]{1,32}$", ErrInvalidInput)
	}
	if _, reserved := reservedDBIdentifiers[ident]; reserved {
		return fmt.Errorf("%w: database identifier %q is reserved", ErrInvalidInput, ident)
	}
	return nil
}

func ValidateSecret(secret string) error {
	if len(secret) < minSecretLength || len(secret) > maxSecretLength {
		return fmt.Errorf("%w: password must be between %d and %d characters", ErrInvalidInput, minSecretLength, maxSecretLength)
	}
	if strings.ContainsAny(secret, "\x00\r\n") {
		return fmt.Errorf("%w: password contains forbidden control characters", ErrInvalidInput)
	}
	return nil
}

func IsReadOnlySystemService(service string) bool {
	_, ok := readOnlyServices[service]
	return ok
}

func ValidateControllableService(service string) error {
	if _, ok := controllableServices[service]; !ok {
		return fmt.Errorf("%w: service %q is not controllable", ErrInvalidInput, service)
	}
	return nil
}

func ValidateServiceAction(action string) error {
	if _, ok := serviceActions[action]; !ok {
		return fmt.Errorf("%w: action %q must be reload or restart", ErrInvalidInput, action)
	}
	return nil
}

func ValidateDocrootSubpath(subpath string) error {
	if subpath == "" {
		return nil
	}
	if len(subpath) > 64 {
		return fmt.Errorf("%w: docroot subpath must be 64 characters or fewer", ErrInvalidInput)
	}
	if strings.ContainsAny(subpath, "\x00\\") {
		return fmt.Errorf("%w: docroot subpath contains forbidden characters", ErrInvalidInput)
	}
	if strings.HasPrefix(subpath, "/") || strings.HasSuffix(subpath, "/") || strings.Contains(subpath, "//") || strings.Contains(subpath, "..") {
		return fmt.Errorf("%w: docroot subpath format is invalid", ErrInvalidInput)
	}
	if !docrootSubpathRe.MatchString(subpath) {
		return fmt.Errorf("%w: docroot subpath format is invalid", ErrInvalidInput)
	}
	for _, seg := range strings.Split(subpath, "/") {
		if seg == "" || seg == "." || seg == ".." || strings.HasPrefix(seg, ".") {
			return fmt.Errorf("%w: docroot subpath contains forbidden segment", ErrInvalidInput)
		}
	}
	return nil
}

func ValidatePHPConfig(cfg PHPConfig) error {
	switch cfg.MemoryLimitMB {
	case 64, 128, 256:
	default:
		return fmt.Errorf("%w: memory_limit_mb must be 64, 128, or 256", ErrInvalidInput)
	}
	switch cfg.MaxExecutionTime {
	case 30, 60, 120:
	default:
		return fmt.Errorf("%w: max_execution_time must be 30, 60, or 120", ErrInvalidInput)
	}
	if cfg.UploadMaxMB < 1 || cfg.UploadMaxMB > 95 {
		return fmt.Errorf("%w: upload_max_mb must be between 1 and 95", ErrInvalidInput)
	}
	return nil
}

func ValidateGitRepoFullName(repo string) error {
	if !gitRepoRe.MatchString(repo) || strings.Contains(repo, "..") {
		return fmt.Errorf("%w: invalid git repository name", ErrInvalidInput)
	}
	owner, name, ok := strings.Cut(repo, "/")
	if !ok || owner == "" || name == "" {
		return fmt.Errorf("%w: invalid git repository name", ErrInvalidInput)
	}
	if owner == "." || owner == ".." || strings.HasPrefix(owner, "-") {
		return fmt.Errorf("%w: invalid git repository owner", ErrInvalidInput)
	}
	if name == "." || name == ".." || strings.HasPrefix(name, "-") {
		return fmt.Errorf("%w: invalid git repository name", ErrInvalidInput)
	}
	return nil
}

func ValidateGitBranch(branch string) error {
	if !gitBranchRe.MatchString(branch) {
		return fmt.Errorf("%w: invalid git branch name", ErrInvalidInput)
	}
	if strings.Contains(branch, "..") ||
		strings.Contains(branch, "//") ||
		strings.Contains(branch, "@{") ||
		strings.Contains(branch, "/.") ||
		strings.HasSuffix(branch, "/") ||
		strings.HasSuffix(branch, ".") ||
		strings.HasSuffix(branch, ".lock") {
		return fmt.Errorf("%w: invalid git branch name", ErrInvalidInput)
	}
	return nil
}

func ValidateGitHubToken(token string) error {
	if token == "" || len(token) > 512 {
		return fmt.Errorf("%w: github token must be between 1 and 512 characters", ErrInvalidInput)
	}
	if strings.ContainsAny(token, "\x00\r\n") {
		return fmt.Errorf("%w: github token contains forbidden control characters", ErrInvalidInput)
	}
	return nil
}

func ValidateGitPostDeployPreset(preset string) error {
	switch preset {
	case "", "none", "composer_install":
		return nil
	default:
		return fmt.Errorf("%w: unsupported post_deploy_preset %q", ErrInvalidInput, preset)
	}
}

func ValidateCronCommand(commandType, commandTarget string) error {
	switch commandType {
	case "laravel_schedule":
		if commandTarget != "" {
			return fmt.Errorf("%w: laravel_schedule must not specify command_target", ErrInvalidInput)
		}
		return nil
	case "ci4_spark":
		if !cronSparkRe.MatchString(commandTarget) {
			return fmt.Errorf("%w: invalid ci4_spark command_target", ErrInvalidInput)
		}
		return nil
	case "php_script":
		if !cronPHPScriptRe.MatchString(commandTarget) {
			return fmt.Errorf("%w: invalid php_script command_target", ErrInvalidInput)
		}
		if strings.HasPrefix(commandTarget, "/") ||
			strings.HasPrefix(commandTarget, "-") ||
			strings.Contains(commandTarget, "..") ||
			strings.Contains(commandTarget, "//") {
			return fmt.Errorf("%w: invalid php_script command_target path", ErrInvalidInput)
		}
		for _, seg := range strings.Split(commandTarget, "/") {
			if seg == "" || seg == "." || seg == ".." || strings.HasPrefix(seg, ".") {
				return fmt.Errorf("%w: php_script path contains forbidden segment", ErrInvalidInput)
			}
		}
		return nil
	default:
		return fmt.Errorf("%w: unsupported cron command_type %q", ErrInvalidInput, commandType)
	}
}

func ValidateFrameworkAction(action string) error {
	switch action {
	case "laravel_storage_link", "laravel_optimize_clear", "laravel_migrate", "ci4_cache_clear", "ci4_migrate":
		return nil
	default:
		return fmt.Errorf("%w: unsupported framework action %q", ErrInvalidInput, action)
	}
}
