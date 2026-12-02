/** What `app:getControlInfo` reports for the Settings orchestrator row. */
export type ControlInfo = {
  /** `dashctl`, the command line other agents reach Dash with. */
  dashctlPath: string;
  /** False on win32: dashctl is a shell script, so the control API never starts. */
  supported: boolean;
};
