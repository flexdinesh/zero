package cmd

import (
	"github.com/flexdinesh/zero/internal/notices"
	"github.com/spf13/cobra"
)

// newLicensesCommand prints Zero's license and the third-party notices the
// build embeds (decision 0219).
func newLicensesCommand() *cobra.Command {
	return &cobra.Command{
		Use:           "licenses",
		Short:         "Print the licenses of zero and the software it contains",
		Args:          cobra.NoArgs,
		SilenceUsage:  true,
		SilenceErrors: true,
		RunE: func(command *cobra.Command, _ []string) error {
			return notices.Write(command.OutOrStdout())
		},
	}
}
